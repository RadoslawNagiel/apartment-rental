import { Injectable, signal } from '@angular/core';
import {
  ApartmentCriterion,
  ApartmentOffer,
  CriterionStatus,
  NewApartmentOffer
} from '../models/apartment-offer.model';

const STORAGE_KEY = 'warszawa-mieszkania.apartment-offers';
const CRITERIA_STORAGE_KEY = 'warszawa-mieszkania.apartment-criteria';
const DEFAULT_CRITERION_STATUS: CriterionStatus = 'unknown';

@Injectable({ providedIn: 'root' })
export class ApartmentOfferService {
  public readonly criteria = signal<ApartmentCriterion[]>(this.readCriteria());
  public readonly offers = signal<ApartmentOffer[]>(this.readOffers());

  public add(offer: NewApartmentOffer): void {
    const newOffer: ApartmentOffer = {
      ...offer,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      criterionStatuses: this.completeCriterionStatuses(offer.criterionStatuses)
    };

    this.offers.update((currentOffers) => [newOffer, ...currentOffers]);
    this.persistOffers();
  }

  public update(offerId: string, offer: NewApartmentOffer): void {
    this.offers.update((currentOffers) => currentOffers.map((currentOffer) => {
      if (currentOffer.id !== offerId) {
        return currentOffer;
      }

      return {
        ...currentOffer,
        ...offer,
        criterionStatuses: this.completeCriterionStatuses(offer.criterionStatuses)
      };
    }));
    this.persistOffers();
  }

  public remove(offerId: string): void {
    this.offers.update((currentOffers) => currentOffers.filter((offer) => offer.id !== offerId));
    this.persistOffers();
  }

  public importData(value: unknown): void {
    if (
      !this.isRecord(value)
      || (value['version'] !== 1 && value['version'] !== 2)
      || !Array.isArray(value['criteria'])
      || !Array.isArray(value['offers'])
    ) {
      throw new Error('Plik nie zawiera prawidłowej kopii danych mieszkań.');
    }

    const importedCriteria = value['criteria'].map((criterion: unknown) => {
      if (!this.isRecord(criterion) || typeof criterion['id'] !== 'string' || criterion['id'].length === 0 || typeof criterion['name'] !== 'string' || criterion['name'].trim().length === 0) {
        throw new Error('Plik zawiera nieprawidłowe kryterium.');
      }

      return { id: criterion['id'], name: criterion['name'].trim() };
    });

    const criterionIds = new Set<string>();
    const criterionNames: string[] = [];
    for (const criterion of importedCriteria) {
      if (
        criterionIds.has(criterion.id)
        || criterionNames.some((name) => name.localeCompare(criterion.name, 'pl-PL', { sensitivity: 'base' }) === 0)
      ) {
        throw new Error('Plik zawiera powtórzone kryteria.');
      }
      criterionIds.add(criterion.id);
      criterionNames.push(criterion.name);
    }

    const importedOffers = value['offers'].map((offer: unknown) =>
      this.normalizeImportedOffer(offer, criterionIds, value['version'] === 1)
    );
    const offerIds = new Set<string>();
    for (const offer of importedOffers) {
      if (offerIds.has(offer.id)) {
        throw new Error('Plik zawiera powtórzone oferty.');
      }
      offerIds.add(offer.id);
    }

    this.criteria.set(importedCriteria);
    this.offers.set(importedOffers);
    this.persistCriteria();
    this.persistOffers();
  }

  public addCriterion(name: string): boolean {
    const normalizedName = name.trim();
    if (normalizedName.length === 0) {
      return false;
    }

    const alreadyExists = this.criteria().some((criterion) =>
      criterion.name.localeCompare(normalizedName, 'pl-PL', { sensitivity: 'base' }) === 0
    );
    if (alreadyExists) {
      return false;
    }

    const newCriterion: ApartmentCriterion = {
      id: crypto.randomUUID(),
      name: normalizedName
    };

    this.criteria.update((currentCriteria) => [...currentCriteria, newCriterion]);
    this.offers.update((currentOffers) => currentOffers.map((offer) => ({
      ...offer,
      criterionStatuses: {
        ...offer.criterionStatuses,
        [newCriterion.id]: DEFAULT_CRITERION_STATUS
      }
    })));

    this.persistCriteria();
    this.persistOffers();
    return true;
  }

  private readOffers(): ApartmentOffer[] {
    try {
      const storedValue = localStorage.getItem(STORAGE_KEY);
      if (storedValue === null) {
        return [];
      }

      const parsedValue: unknown = JSON.parse(storedValue);
      if (!Array.isArray(parsedValue)) {
        return [];
      }

      const needsMigration = parsedValue.some((value: unknown) =>
        this.isRecord(value)
        && (
          'rentText' in value
          || typeof value['rentPrice'] !== 'number'
          || typeof value['description'] !== 'string'
          || typeof value['archived'] !== 'boolean'
        )
      );
      const offers = parsedValue
        .map((value: unknown) => this.normalizeApartmentOffer(value))
        .filter((offer): offer is ApartmentOffer => offer !== null);

      if (needsMigration) {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(offers));
        } catch {
          console.error('Nie udało się zaktualizować ofert w pamięci przeglądarki.');
        }
      }

      return offers;
    } catch {
      return [];
    }
  }

  private readCriteria(): ApartmentCriterion[] {
    try {
      const storedValue = localStorage.getItem(CRITERIA_STORAGE_KEY);
      if (storedValue === null) {
        return [];
      }

      const parsedValue: unknown = JSON.parse(storedValue);
      if (!Array.isArray(parsedValue)) {
        return [];
      }

      return parsedValue.filter((value: unknown): value is ApartmentCriterion => {
        if (typeof value !== 'object' || value === null) {
          return false;
        }

        const record = value as Record<string, unknown>;
        return typeof record['id'] === 'string' && typeof record['name'] === 'string';
      });
    } catch {
      return [];
    }
  }

  private normalizeApartmentOffer(value: unknown): ApartmentOffer | null {
    if (typeof value !== 'object' || value === null) {
      return null;
    }

    const record = value as Record<string, unknown>;
    if (
      typeof record['id'] !== 'string'
      || typeof record['latitude'] !== 'number'
      || typeof record['longitude'] !== 'number'
      || typeof record['areaSquareMeters'] !== 'number'
      || typeof record['offerUrl'] !== 'string'
      || typeof record['createdAt'] !== 'string'
    ) {
      return null;
    }

    const legacyDescription = typeof record['rentText'] === 'string' ? record['rentText'] : null;
    const isLegacyOffer = legacyDescription !== null;
    const rentPrice = typeof record['rentPrice'] === 'number' && Number.isFinite(record['rentPrice']) && record['rentPrice'] >= 0
      ? record['rentPrice']
      : isLegacyOffer ? 0 : null;
    const description = typeof record['description'] === 'string'
      ? record['description']
      : legacyDescription;
    if (rentPrice === null || description === null) {
      return null;
    }

    const storedStatuses = this.isCriterionStatuses(record['criterionStatuses'])
      ? record['criterionStatuses']
      : {};

    return {
      id: record['id'],
      latitude: record['latitude'],
      longitude: record['longitude'],
      rentPrice,
      description,
      areaSquareMeters: record['areaSquareMeters'],
      offerUrl: record['offerUrl'],
      createdAt: record['createdAt'],
      archived: typeof record['archived'] === 'boolean' ? record['archived'] : false,
      criterionStatuses: this.completeCriterionStatuses(storedStatuses)
    };
  }

  private normalizeImportedOffer(
    value: unknown,
    criterionIds: ReadonlySet<string>,
    isLegacyOffer: boolean
  ): ApartmentOffer {
    if (
      !this.isRecord(value)
      || typeof value['id'] !== 'string'
      || value['id'].length === 0
      || typeof value['latitude'] !== 'number'
      || !Number.isFinite(value['latitude'])
      || value['latitude'] < -90
      || value['latitude'] > 90
      || typeof value['longitude'] !== 'number'
      || !Number.isFinite(value['longitude'])
      || value['longitude'] < -180
      || value['longitude'] > 180
      || typeof value['areaSquareMeters'] !== 'number'
      || !Number.isFinite(value['areaSquareMeters'])
      || value['areaSquareMeters'] <= 0
      || typeof value['offerUrl'] !== 'string'
      || typeof value['createdAt'] !== 'string'
      || !Number.isFinite(Date.parse(value['createdAt']))
    ) {
      throw new Error('Plik zawiera nieprawidłową ofertę.');
    }

    const rentPrice = isLegacyOffer ? 0 : value['rentPrice'];
    const description = isLegacyOffer ? value['rentText'] : value['description'] ?? '';
    if (
      typeof rentPrice !== 'number'
      || !Number.isFinite(rentPrice)
      || rentPrice < 0
      || typeof description !== 'string'
      || (isLegacyOffer && description.trim().length === 0)
    ) {
      throw new Error('Plik zawiera nieprawidłową cenę lub opis oferty.');
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(value['offerUrl']);
    } catch {
      throw new Error('Plik zawiera nieprawidłowy link do oferty.');
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Plik zawiera nieprawidłowy link do oferty.');
    }

    const storedStatuses = value['criterionStatuses'] ?? {};
    if (!this.isCriterionStatuses(storedStatuses) || Object.keys(storedStatuses).some((id) => !criterionIds.has(id))) {
      throw new Error('Plik zawiera nieprawidłowe stany kryteriów.');
    }

    const criterionStatuses: Record<string, CriterionStatus> = {};
    for (const id of criterionIds) {
      criterionStatuses[id] = storedStatuses[id] ?? DEFAULT_CRITERION_STATUS;
    }

    return {
      id: value['id'],
      latitude: value['latitude'],
      longitude: value['longitude'],
      rentPrice,
      description,
      areaSquareMeters: value['areaSquareMeters'],
      offerUrl: parsedUrl.toString(),
      createdAt: value['createdAt'],
      archived: typeof value['archived'] === 'boolean' ? value['archived'] : false,
      criterionStatuses
    };
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private isCriterionStatuses(value: unknown): value is Readonly<Record<string, CriterionStatus>> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }

    return Object.values(value).every((status) =>
      status === 'included' || status === 'excluded' || status === 'unknown'
    );
  }

  private completeCriterionStatuses(
    statuses: Readonly<Record<string, CriterionStatus>>
  ): Readonly<Record<string, CriterionStatus>> {
    const completedStatuses: Record<string, CriterionStatus> = { ...statuses };

    for (const criterion of this.criteria()) {
      completedStatuses[criterion.id] ??= DEFAULT_CRITERION_STATUS;
    }

    return completedStatuses;
  }

  private persistOffers(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.offers()));
    } catch {
      console.error('Nie udało się zapisać ofert w pamięci przeglądarki.');
    }
  }

  private persistCriteria(): void {
    try {
      localStorage.setItem(CRITERIA_STORAGE_KEY, JSON.stringify(this.criteria()));
    } catch {
      console.error('Nie udało się zapisać kryteriów w pamięci przeglądarki.');
    }
  }
}
