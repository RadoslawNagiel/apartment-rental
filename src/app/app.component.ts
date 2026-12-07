import { AfterViewInit, Component, computed, ElementRef, inject, OnDestroy, signal, ViewChild } from "@angular/core";
import { FormsModule } from "@angular/forms";
import * as L from "leaflet";
import { ApartmentOffer, CriterionStatus, NewApartmentOffer } from "./models/apartment-offer.model";
import { ApartmentOfferService } from "./services/apartment-offer.service";

interface ArcGisStationFeature {
	readonly attributes?: {
		readonly name?: string;
	};
	readonly geometry?: {
		readonly x?: number;
		readonly y?: number;
	};
}

interface ArcGisStationResponse {
	readonly features?: readonly ArcGisStationFeature[];
}

interface OverpassTramMember {
	readonly type?: string;
	readonly role?: string;
	readonly ref?: number;
	readonly geometry?: readonly {
		readonly lat?: number;
		readonly lon?: number;
	}[];
}

interface OverpassTramRelation {
	readonly tags?: {
		readonly ref?: string;
	};
	readonly members?: readonly OverpassTramMember[];
}

interface OverpassTramResponse {
	readonly elements?: readonly OverpassTramRelation[];
}

interface TramLineDisplay {
	readonly number: string;
	readonly color: string;
	readonly visible: boolean;
}

const METRO_STATION_SEQUENCE = {
	M1: [
		"Młociny",
		"Wawrzyszew",
		"Stare Bielany",
		"Słodowiec",
		"Marymont",
		"Plac Wilsona",
		"Dworzec Gdański",
		"Ratusz Arsenał",
		"Świętokrzyska",
		"Centrum",
		"Politechnika",
		"Pole Mokotowskie",
		"Racławicka",
		"Wierzbno",
		"Wilanowska",
		"Służew",
		"Ursynów",
		"Stokłosy",
		"Imielin",
		"Natolin",
		"Kabaty",
	],
	M2: [
		"Bemowo",
		"Ulrychów",
		"Księcia Janusza",
		"Młynów",
		"Płocka",
		"Rondo Daszyńskiego",
		"Rondo ONZ",
		"Świętokrzyska",
		"Nowy Świat-Uniwersytet",
		"Centrum Nauki Kopernik",
		"Stadion Narodowy",
		"Dworzec Wileński",
		"Szwedzka",
		"Targówek Mieszkaniowy",
		"Trocka",
		"Zacisze",
		"Kondratowicza",
		"Bródno",
	],
} as const;

const METRO_STATIONS_SOURCE =
	"https://services.arcgis.com/G295WI0RtbsgPOE4/arcgis/rest/services/metro_warszawa/FeatureServer/1/query?where=1%3D1&outFields=name&returnGeometry=true&outSR=4326&f=json";
const OVERPASS_TRAM_QUERY = '[out:json][timeout:35][bbox:52.05,20.70,52.45,21.40];relation["type"="route"]["route"="tram"]["ref"];out body geom;';
const OVERPASS_API_ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"] as const;
const TRAM_LINE_HUE_STEP = 137.508;

@Component({
	selector: "app-root",
	standalone: true,
	imports: [FormsModule],
	templateUrl: "./app.component.html",
})
export class AppComponent implements AfterViewInit, OnDestroy {
	@ViewChild("mapElement", { static: true })
	protected mapElement!: ElementRef<HTMLDivElement>;

	private readonly offerService = inject(ApartmentOfferService);
	private map: L.Map | null = null;
	private readonly offerMarkerLayer = L.layerGroup();
	private readonly metroLayer = L.layerGroup();
	private readonly tramLineLayers = new Map<string, L.LayerGroup>();
	private tramRequestController: AbortController | null = null;
	private draftMarker: L.Marker | null = null;

	protected readonly offers = this.offerService.offers;
	protected readonly criteria = this.offerService.criteria;
	protected readonly criterionFilters = signal<Readonly<Record<string, CriterionStatus>>>({});
	protected readonly filteredOffers = computed(() => {
		const filters = this.criterionFilters();
		return this.offers().filter((offer) =>
			Object.entries(filters).every(([criterionId, status]) => (offer.criterionStatuses[criterionId] ?? "unknown") === status),
		);
	});
	protected readonly offerSortOrder = signal<"added" | "rentPrice">("added");
	protected readonly sortedOffers = computed(() => {
		const offers = this.filteredOffers();
		const activeOffers = offers.filter((offer) => !offer.archived);
		const archivedOffers = offers.filter((offer) => offer.archived);
		if (this.offerSortOrder() === "rentPrice") {
			activeOffers.sort((first, second) => first.rentPrice - second.rentPrice);
			archivedOffers.sort((first, second) => first.rentPrice - second.rentPrice);
		}
		return [...activeOffers, ...archivedOffers];
	});
	protected readonly selectedOfferId = signal<string | null>(null);
	protected readonly selectedOffer = computed(() => this.filteredOffers().find((offer) => offer.id === this.selectedOfferId()) ?? null);
	protected readonly isAddingOffer = signal(false);
	protected readonly isOfferFormOpen = signal(false);
	protected readonly isEditingOffer = signal(false);
	protected readonly isMetroVisible = signal(true);
	protected readonly tramLines = signal<readonly TramLineDisplay[]>([]);
	protected readonly tramStatus = signal<"loading" | "ready" | "error">("loading");
	protected readonly visibleTramLinesCount = computed(() => this.tramLines().filter((line) => line.visible).length);
	protected readonly isTramPanelExpanded = signal(true);
	protected readonly draftLatitude = signal<number | null>(null);
	protected readonly draftLongitude = signal<number | null>(null);
	protected readonly metroStatus = signal<"loading" | "ready" | "error">("loading");
	protected readonly dataTransferMessage = signal("");

	protected rentPrice = 0;
	protected description = "";
	protected areaSquareMeters: number | null = null;
	protected offerUrl = "";
	protected newCriterionName = "";
	protected criterionError = "";
	protected criterionStatuses: Record<string, CriterionStatus> = {};
	protected editingOfferId: string | null = null;
	protected archived = false;

	public ngAfterViewInit(): void {
		this.initializeMap();
		this.renderOfferMarkers();
		void this.loadMetroStations();
		void this.loadTramRoutes();
	}

	public ngOnDestroy(): void {
		this.tramRequestController?.abort();
		this.map?.remove();
		this.map = null;
	}

	protected startAddingOffer(): void {
		this.selectedOfferId.set(null);
		this.isEditingOffer.set(false);
		this.editingOfferId = null;
		this.clearDraftMarker();
		this.resetOfferFields();
		this.initializeCriterionStatuses();
		this.draftLatitude.set(null);
		this.draftLongitude.set(null);
		this.isAddingOffer.set(true);
		this.isOfferFormOpen.set(false);
		this.renderOfferMarkers();
	}

	protected cancelAddingOffer(): void {
		this.isAddingOffer.set(false);
		this.isOfferFormOpen.set(false);
		this.clearDraftMarker();
		this.draftLatitude.set(null);
		this.draftLongitude.set(null);
		this.isEditingOffer.set(false);
		this.editingOfferId = null;
		this.renderOfferMarkers();
	}

	protected submitOffer(): void {
		const latitude = this.draftLatitude();
		const longitude = this.draftLongitude();
		const area = this.areaSquareMeters;

		if (latitude === null || longitude === null || area === null || area <= 0 || !Number.isFinite(this.rentPrice) || this.rentPrice < 0) {
			return;
		}

		const normalizedUrl = this.normalizeOfferUrl(this.offerUrl);
		if (normalizedUrl === null) {
			return;
		}

		const offerData: NewApartmentOffer = {
			latitude,
			longitude,
			rentPrice: this.rentPrice,
			description: this.description.trim(),
			areaSquareMeters: area,
			offerUrl: normalizedUrl,
			archived: this.archived,
			criterionStatuses: this.getCompletedCriterionStatuses(),
		};

		if (this.isEditingOffer() && this.editingOfferId !== null) {
			const updatedOfferId = this.editingOfferId;
			this.offerService.update(updatedOfferId, offerData);
			this.selectedOfferId.set(updatedOfferId);
		} else {
			this.offerService.add(offerData);
			this.selectedOfferId.set(this.offers()[0]?.id ?? null);
		}

		this.resetForm();
		this.renderOfferMarkers();
	}

	protected selectOffer(offer: ApartmentOffer): void {
		this.selectedOfferId.set(offer.id);
		this.renderOfferMarkers();
		this.map?.flyTo([offer.latitude, offer.longitude], 15, { duration: 0.6 });
	}

	protected closeOfferDetails(): void {
		this.selectedOfferId.set(null);
		this.renderOfferMarkers();
	}

	protected editOffer(offer: ApartmentOffer): void {
		this.isAddingOffer.set(false);
		this.isEditingOffer.set(true);
		this.editingOfferId = offer.id;
		this.selectedOfferId.set(offer.id);
		this.renderOfferMarkers();
		this.rentPrice = offer.rentPrice;
		this.description = offer.description;
		this.areaSquareMeters = offer.areaSquareMeters;
		this.offerUrl = offer.offerUrl;
		this.archived = offer.archived;
		this.criterionStatuses = { ...offer.criterionStatuses };
		this.draftLatitude.set(offer.latitude);
		this.draftLongitude.set(offer.longitude);
		this.clearDraftMarker();
		this.draftMarker = L.marker([offer.latitude, offer.longitude], {
			icon: this.createDraftIcon(),
			draggable: true,
		}).addTo(this.map as L.Map);
		this.attachDraftMarkerEvents();
		this.isOfferFormOpen.set(true);
	}

	protected removeOffer(offerId: string): void {
		const shouldRemove = window.confirm("Czy na pewno usunąć tę ofertę?");
		if (!shouldRemove) {
			return;
		}

		this.offerService.remove(offerId);
		this.selectedOfferId.set(null);
		this.renderOfferMarkers();
	}

	protected toggleOfferArchived(offer: ApartmentOffer): void {
		this.offerService.update(offer.id, {
			latitude: offer.latitude,
			longitude: offer.longitude,
			rentPrice: offer.rentPrice,
			description: offer.description,
			areaSquareMeters: offer.areaSquareMeters,
			offerUrl: offer.offerUrl,
			archived: !offer.archived,
			criterionStatuses: offer.criterionStatuses,
		});
		this.renderOfferMarkers();
	}

	protected addCriterion(): void {
		const wasAdded = this.offerService.addCriterion(this.newCriterionName);
		if (wasAdded) {
			this.newCriterionName = "";
			this.criterionError = "";
			this.initializeMissingCriterionStatuses();
			return;
		}

		this.criterionError = this.newCriterionName.trim().length > 0 ? "Takie kryterium już istnieje." : "Wpisz nazwę kryterium.";
	}

	protected setCriterionStatus(criterionId: string, status: CriterionStatus): void {
		this.criterionStatuses = {
			...this.criterionStatuses,
			[criterionId]: status,
		};
	}

	protected setCriterionFilter(criterionId: string, status: CriterionStatus | "any"): void {
		this.criterionFilters.update((filters) => {
			const updatedFilters = { ...filters };
			if (status === "any") {
				delete updatedFilters[criterionId];
			} else {
				updatedFilters[criterionId] = status;
			}
			return updatedFilters;
		});

		if (!this.filteredOffers().some((offer) => offer.id === this.selectedOfferId())) {
			this.selectedOfferId.set(null);
		}
		this.renderOfferMarkers();
	}

	protected clearCriterionFilters(): void {
		this.criterionFilters.set({});
		this.renderOfferMarkers();
	}

	protected exportData(): void {
		const backup = {
			version: 2,
			criteria: this.criteria(),
			offers: this.offers(),
		};
		const file = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
		const downloadUrl = URL.createObjectURL(file);
		const downloadLink = document.createElement("a");
		downloadLink.href = downloadUrl;
		downloadLink.download = `mieszkania-warszawa-${new Date().toISOString().slice(0, 10)}.json`;
		downloadLink.click();
		window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
		this.dataTransferMessage.set("Dane zostały wyeksportowane.");
	}

	protected async importData(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (file === undefined) {
			return;
		}

		this.dataTransferMessage.set("");
		try {
			const importedData: unknown = JSON.parse(await file.text());
			if ((this.offers().length > 0 || this.criteria().length > 0) && !window.confirm("Import zastąpi wszystkie obecne oferty i kryteria. Czy kontynuować?")) {
				return;
			}

			this.offerService.importData(importedData);
			this.selectedOfferId.set(null);
			this.criterionFilters.set({});
			this.cancelAddingOffer();
			this.dataTransferMessage.set("Dane zostały zaimportowane.");
		} catch (error) {
			this.dataTransferMessage.set(
				error instanceof SyntaxError
					? "Wybrany plik nie zawiera poprawnego JSON-u."
					: error instanceof Error
						? error.message
						: "Nie udało się odczytać pliku JSON.",
			);
		} finally {
			input.value = "";
		}
	}

	protected getCriterionStatus(offer: ApartmentOffer, criterionId: string): CriterionStatus {
		return offer.criterionStatuses[criterionId] ?? "unknown";
	}

	protected getCriterionStatusSymbol(status: CriterionStatus): string {
		switch (status) {
			case "included":
				return "✓";
			case "excluded":
				return "✕";
			case "unknown":
				return "?";
		}
	}

	protected getCriterionStatusLabel(status: CriterionStatus): string {
		switch (status) {
			case "included":
				return "Zawiera";
			case "excluded":
				return "Nie zawiera";
			case "unknown":
				return "Nie wiadomo";
		}
	}

	protected toggleMetroVisibility(): void {
		this.isMetroVisible.update((visible) => !visible);
		if (this.isMetroVisible()) {
			if (this.map !== null) {
				this.metroLayer.addTo(this.map);
			}
			return;
		}

		this.map?.removeLayer(this.metroLayer);
	}

	protected toggleTramPanel(): void {
		this.isTramPanelExpanded.update((expanded) => !expanded);
	}

	protected toggleTramLine(lineNumber: string): void {
		const line = this.tramLines().find((tramLine) => tramLine.number === lineNumber);
		const layer = this.tramLineLayers.get(lineNumber);
		if (line === undefined || layer === undefined) {
			return;
		}

		const shouldShow = !line.visible;
		this.tramLines.update((lines) => lines.map((tramLine) => (tramLine.number === lineNumber ? { ...tramLine, visible: shouldShow } : tramLine)));

		if (this.map === null) {
			return;
		}

		if (shouldShow) {
			layer.addTo(this.map);
		} else {
			this.map.removeLayer(layer);
		}
	}

	protected setAllTramLinesVisibility(visible: boolean): void {
		this.tramLines.update((lines) => lines.map((line) => ({ ...line, visible })));
		const currentMap = this.map;
		if (currentMap === null) {
			return;
		}

		for (const layer of this.tramLineLayers.values()) {
			if (visible) {
				layer.addTo(currentMap);
			} else {
				currentMap.removeLayer(layer);
			}
		}
	}

	protected formatCoordinates(latitude: number, longitude: number): string {
		return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
	}

	protected formatRentPrice(price: number): string {
		return new Intl.NumberFormat("pl-PL", {
			style: "currency",
			currency: "PLN",
			maximumFractionDigits: 0,
		}).format(price);
	}

	protected setOfferSortOrder(event: Event): void {
		const value = (event.currentTarget as HTMLSelectElement).value;
		this.offerSortOrder.set(value === "rentPrice" ? "rentPrice" : "added");
	}

	private initializeMap(): void {
		this.map = L.map(this.mapElement.nativeElement, {
			center: [52.2297, 21.0122],
			zoom: 12,
			zoomControl: false,
			preferCanvas: true,
		});

		L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
			maxZoom: 19,
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
		}).addTo(this.map);

		L.control.zoom({ position: "bottomright" }).addTo(this.map);
		this.offerMarkerLayer.addTo(this.map);
		this.metroLayer.addTo(this.map);

		this.map.on("click", (event: L.LeafletMouseEvent) => {
			if (!this.isAddingOffer()) {
				return;
			}

			this.placeDraftMarker(event.latlng);
		});

		window.setTimeout(() => this.map?.invalidateSize(), 100);
	}

	private placeDraftMarker(position: L.LatLng): void {
		this.draftLatitude.set(position.lat);
		this.draftLongitude.set(position.lng);
		this.isAddingOffer.set(false);
		this.isOfferFormOpen.set(true);
		this.clearDraftMarker();

		this.draftMarker = L.marker(position, { icon: this.createDraftIcon(), draggable: true }).addTo(this.map as L.Map);
		this.attachDraftMarkerEvents();
	}

	private renderOfferMarkers(): void {
		this.offerMarkerLayer.clearLayers();

		for (const offer of this.filteredOffers()) {
			if (this.isEditingOffer() && this.editingOfferId === offer.id) {
				continue;
			}

			const isSelected = this.selectedOfferId() === offer.id;
			const marker = L.marker([offer.latitude, offer.longitude], {
				icon: this.createOfferIcon(isSelected, offer.archived),
				zIndexOffset: isSelected ? 1000 : 0,
			});
			marker.on("click", () => {
				this.selectedOfferId.set(offer.id);
				this.renderOfferMarkers();
			});
			marker.addTo(this.offerMarkerLayer);
		}
	}

	private async loadTramRoutes(): Promise<void> {
		const requestController = new AbortController();
		this.tramRequestController = requestController;
		try {
			const response = await this.fetchTramRoutes(requestController.signal);
			const lineSegments = this.createTramLineSegments(response.elements ?? []);
			if (lineSegments.size === 0) {
				throw new Error("Nie znaleziono przebiegów linii tramwajowych.");
			}

			const lines = [...lineSegments.entries()].sort(([firstNumber], [secondNumber]) => firstNumber.localeCompare(secondNumber, "pl", { numeric: true }));
			const currentMap = this.map;
			if (currentMap === null) {
				return;
			}

			lines.forEach(([lineNumber, segments], index) => {
				const color = this.getTramLineColor(index);
				const layer = L.layerGroup();
				for (const coordinates of segments.values()) {
					L.polyline(coordinates, {
						color,
						weight: 3.5,
						opacity: 0.88,
						lineCap: "round",
						lineJoin: "round",
					}).addTo(layer);
				}

				this.tramLineLayers.set(lineNumber, layer);
				layer.addTo(currentMap);
			});

			this.tramLines.set(
				lines.map(([number], index) => ({
					number,
					color: this.getTramLineColor(index),
					visible: true,
				})),
			);
			this.tramStatus.set("ready");
		} catch {
			if (!requestController.signal.aborted) {
				this.tramStatus.set("error");
			}
		}
	}

	private async fetchTramRoutes(signal: AbortSignal): Promise<OverpassTramResponse> {
		let lastError: Error | null = null;
		for (const endpoint of OVERPASS_API_ENDPOINTS) {
			try {
				const response = await fetch(endpoint, {
					method: "POST",
					headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
					body: `data=${encodeURIComponent(OVERPASS_TRAM_QUERY)}`,
					signal,
				});
				if (!response.ok) {
					throw new Error(`Błąd pobierania linii tramwajowych: ${response.status}`);
				}

				const result: unknown = await response.json();
				if (typeof result !== "object" || result === null || !("elements" in result) || !Array.isArray(result.elements)) {
					throw new Error("Nieprawidłowy format danych linii tramwajowych.");
				}

				return result as OverpassTramResponse;
			} catch (error) {
				if (signal.aborted) {
					throw error;
				}
				lastError = error instanceof Error ? error : new Error("Nie udało się pobrać linii tramwajowych.");
			}
		}

		throw lastError ?? new Error("Nie udało się pobrać linii tramwajowych.");
	}

	private getTramLineColor(lineIndex: number): string {
		const hue = Math.round((lineIndex * TRAM_LINE_HUE_STEP) % 360);
		return `hsl(${hue} 68% 42%)`;
	}

	private createTramLineSegments(relations: readonly OverpassTramRelation[]): Map<string, Map<string, L.LatLngTuple[]>> {
		const lines = new Map<string, Map<string, L.LatLngTuple[]>>();

		for (const relation of relations) {
			const lineReferences =
				relation.tags?.ref
					?.split(/[;,/]/)
					.map((reference) => reference.trim())
					.filter(Boolean) ?? [];
			if (lineReferences.length === 0) {
				continue;
			}

			const routeSegments = (relation.members ?? [])
				.filter(
					(member) =>
						member.type === "way" &&
						(member.role === undefined || member.role === "" || member.role === "forward" || member.role === "backward") &&
						(member.geometry?.length ?? 0) >= 2,
				)
				.map((member) => ({
					key: String(member.ref ?? member.geometry?.map((point) => `${point.lat},${point.lon}`).join(";") ?? ""),
					coordinates: (member.geometry ?? [])
						.filter(
							(point): point is { readonly lat: number; readonly lon: number } =>
								typeof point.lat === "number" && Number.isFinite(point.lat) && typeof point.lon === "number" && Number.isFinite(point.lon),
						)
						.map((point) => [point.lat, point.lon] as L.LatLngTuple),
				}))
				.filter((segment) => segment.coordinates.length >= 2);

			for (const lineNumber of lineReferences) {
				if (!/^(?:\d+[A-Za-z]?|[A-Za-z])$/.test(lineNumber)) {
					continue;
				}

				const segments = lines.get(lineNumber) ?? new Map<string, L.LatLngTuple[]>();
				for (const segment of routeSegments) {
					segments.set(segment.key, segment.coordinates);
				}
				lines.set(lineNumber, segments);
			}
		}

		return new Map([...lines.entries()].filter(([, segments]) => segments.size > 0));
	}

	private async loadMetroStations(): Promise<void> {
		try {
			const response = await fetch(METRO_STATIONS_SOURCE);
			if (!response.ok) {
				throw new Error(`Błąd pobierania danych metra: ${response.status}`);
			}

			const result = (await response.json()) as ArcGisStationResponse;
			const stationPositions = this.createStationPositionMap(result.features ?? []);
			const m1Coordinates = this.getLineCoordinates(METRO_STATION_SEQUENCE.M1, stationPositions);
			const m2Coordinates = this.getLineCoordinates(METRO_STATION_SEQUENCE.M2, stationPositions);

			if (m1Coordinates.length < 2 || m2Coordinates.length < 2) {
				throw new Error("Dane stacji metra są niekompletne.");
			}

			this.drawMetroLine(m1Coordinates, "#1788e8");
			this.drawMetroLine(m2Coordinates, "#ed5368");
			this.metroStatus.set("ready");
		} catch {
			this.metroStatus.set("error");
		}
	}

	private createStationPositionMap(features: readonly ArcGisStationFeature[]): Map<string, L.LatLng> {
		const positions = new Map<string, L.LatLng>();

		for (const feature of features) {
			const stationName = feature.attributes?.name;
			const longitude = feature.geometry?.x;
			const latitude = feature.geometry?.y;

			if (stationName === undefined || longitude === undefined || latitude === undefined) {
				continue;
			}

			positions.set(this.normalizeStationName(stationName), L.latLng(latitude, longitude));
		}

		return positions;
	}

	private getLineCoordinates(stationNames: readonly string[], stationPositions: ReadonlyMap<string, L.LatLng>): L.LatLng[] {
		return stationNames
			.map((stationName) => stationPositions.get(this.normalizeStationName(stationName)))
			.filter((position): position is L.LatLng => position !== undefined);
	}

	private normalizeStationName(stationName: string): string {
		return stationName
			.normalize("NFD")
			.replace(/[\u0300-\u036f]/g, "")
			.toLocaleLowerCase("pl-PL")
			.replace(/[^a-z0-9]/g, "");
	}

	private drawMetroLine(coordinates: readonly L.LatLng[], color: string): void {
		L.polyline(
			coordinates.map((coordinate) => [coordinate.lat, coordinate.lng] as L.LatLngTuple),
			{
				color,
				weight: 5,
				opacity: 0.9,
				lineCap: "round",
				lineJoin: "round",
			},
		).addTo(this.metroLayer);

		for (const coordinate of coordinates) {
			L.circleMarker(coordinate, {
				radius: 3.5,
				color,
				weight: 1.5,
				fillColor: "#ffffff",
				fillOpacity: 1,
			}).addTo(this.metroLayer);
		}
	}

	private createOfferIcon(isSelected: boolean, isArchived: boolean): L.DivIcon {
		const selectedClass = isSelected ? " apartment-marker--selected" : "";
		const archivedClass = isArchived ? " apartment-marker--archived" : "";
		return L.divIcon({
			className: "apartment-marker-container",
			html: `<span class="apartment-marker${selectedClass}${archivedClass}"><span class="apartment-marker__center"></span></span>`,
			iconSize: [34, 42],
			iconAnchor: [17, 40],
		});
	}

	private createDraftIcon(): L.DivIcon {
		return L.divIcon({
			className: "draft-marker-container",
			html: '<span class="draft-marker"><span></span></span>',
			iconSize: [36, 44],
			iconAnchor: [18, 42],
		});
	}

	private normalizeOfferUrl(value: string): string | null {
		try {
			const parsedUrl = new URL(value.trim());
			if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
				return null;
			}

			return parsedUrl.toString();
		} catch {
			return null;
		}
	}

	private clearDraftMarker(): void {
		if (this.draftMarker !== null) {
			this.map?.removeLayer(this.draftMarker);
			this.draftMarker = null;
		}
	}

	private resetForm(): void {
		this.resetOfferFields();
		this.isOfferFormOpen.set(false);
		this.isAddingOffer.set(false);
		this.isEditingOffer.set(false);
		this.editingOfferId = null;
		this.draftLatitude.set(null);
		this.draftLongitude.set(null);
		this.clearDraftMarker();
	}

	private resetOfferFields(): void {
		this.rentPrice = 0;
		this.description = "";
		this.areaSquareMeters = null;
		this.offerUrl = "";
		this.archived = false;
		this.criterionStatuses = {};
	}

	private initializeCriterionStatuses(): void {
		this.criterionStatuses = this.criteria().reduce<Record<string, CriterionStatus>>((statuses, criterion) => {
			statuses[criterion.id] = "unknown";
			return statuses;
		}, {});
	}

	private initializeMissingCriterionStatuses(): void {
		for (const criterion of this.criteria()) {
			this.criterionStatuses[criterion.id] ??= "unknown";
		}
		this.criterionStatuses = { ...this.criterionStatuses };
	}

	private getCompletedCriterionStatuses(): Readonly<Record<string, CriterionStatus>> {
		return this.criteria().reduce<Record<string, CriterionStatus>>((statuses, criterion) => {
			statuses[criterion.id] = this.criterionStatuses[criterion.id] ?? "unknown";
			return statuses;
		}, {});
	}

	private attachDraftMarkerEvents(): void {
		this.draftMarker?.on("dragend", () => {
			const currentPosition = this.draftMarker?.getLatLng();
			if (currentPosition === undefined) {
				return;
			}

			this.draftLatitude.set(currentPosition.lat);
			this.draftLongitude.set(currentPosition.lng);
		});
	}
}
