# Mieszkania Warszawa

Aplikacja Angular do zapisywania ofert wynajmu mieszkań na interaktywnej mapie Warszawy.

## Funkcje

- Mapa Warszawy oparta na Leaflet i kafelkach OpenStreetMap.
- Linie M1 i M2 oraz stacje pobierane z publicznej warstwy ArcGIS z lokalizacjami stacji metra.
- Przebiegi warszawskich linii tramwajowych pobierane z relacji tras OpenStreetMap.
- Osobne przełączniki widoczności dla każdej linii tramwajowej oraz opcje pokazania lub ukrycia wszystkich linii.
- Dodawanie mieszkania przez kliknięcie dokładnego miejsca na mapie.
- Możliwość przesunięcia pinezki przed zapisaniem oferty.
- Cena najmu w złotych, sortowanie po cenie lub kolejności dodania.
- Opcjonalny opis dodatkowy oferty, np. informacje o opłatach lub wyposażeniu.
- Metraż oraz link do oryginalnej oferty.
- Kliknięcie pinezki lub elementu listy otwiera szczegóły oferty.
- Usuwanie i edycja zapisanych ofert, w tym przesuwanie pinezki podczas edycji.
- Ręczne dodawanie własnych kryteriów mieszkań, np. Internet, ogródek lub możliwość zwierząt.
- Trzy stany każdego kryterium: `✓ Zawiera`, `✕ Nie zawiera`, `? Nie wiadomo`.
- Nowe kryteria są automatycznie dodawane do wszystkich mieszkań ze stanem `Nie wiadomo`.
- Wybrana oferta ma wyróżnioną pinezkę na mapie.
- Zgodność ze starszymi zapisami: oferty bez danych kryteriów są wczytywane bez utraty podstawowych informacji, a nowe kryteria otrzymują stan `Nie wiadomo`.
- Migracja wcześniejszych ofert: dawna tekstowa cena trafia do opisu, a nowa cena liczbowa jest ustawiana na `0 zł`.
- Dane ofert zapisywane lokalnie w `localStorage` — bez backendu.
- Eksport i import kopii danych w formacie JSON, obejmującej oferty oraz kryteria.
- Układ dostosowany do komputerów i urządzeń mobilnych.

## Wymagania

- Node.js zgodny z Angular 22: `^22.22.3`, `^24.15.0` lub `^26.0.0`.
- npm.

## Uruchomienie

```bash
npm install
npm start
```

Aplikacja będzie dostępna pod adresem `http://localhost:4200`.

## Budowanie

```bash
npm run build
```

Wynik kompilacji znajdziesz w katalogu `dist/`.

## Publikowanie w GitHub Pages

Workflow GitHub Actions buduje aplikację i publikuje ją w GitHub Pages po każdym pushu do gałęzi `main` lub `master`. Możesz też uruchomić go ręcznie w zakładce **Actions**.

Aby włączyć publikowanie, w repozytorium przejdź do **Settings → Pages** i ustaw **Build and deployment → Source** na **GitHub Actions**. Po zakończeniu workflow adres strony będzie widoczny w jego środowisku `github-pages`.

## Zgodność danych

Aplikacja zachowuje dotychczasowy klucz `localStorage` dla ofert (`warszawa-mieszkania.apartment-offers`). Definicje kryteriów są przechowywane osobno pod kluczem `warszawa-mieszkania.apartment-criteria`. Starsze wpisy są automatycznie migrowane podczas odczytu: tekst z dawnego pola ceny staje się opisem, a cena liczbowa otrzymuje wartość `0`.

## Źródła danych mapy

- Podkład mapowy: [OpenStreetMap](https://www.openstreetmap.org/copyright).
- Współrzędne stacji metra: [warstwa ArcGIS — stacje M1 i M2](https://services.arcgis.com/G295WI0RtbsgPOE4/arcgis/rest/services/metro_warszawa/FeatureServer/1).
- Przebiegi linii tramwajowych: relacje tras [OpenStreetMap](https://www.openstreetmap.org/copyright), pobierane przez [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API).

Warstwy stacji metra i linii tramwajowych są pobierane z przeglądarki podczas uruchomienia aplikacji. Do wyświetlenia kafelków mapy i przebiegów komunikacji potrzebne jest połączenie z internetem. Same zapisane oferty pozostają lokalne i nie są wysyłane do żadnego serwera.

## Prywatność i kopia danych

Oferty znajdują się w pamięci `localStorage` danej przeglądarki i profilu użytkownika. Nie są synchronizowane między urządzeniami. Wyczyszczenie danych witryny może je usunąć.
Użyj przycisków **Eksportuj JSON** i **Importuj JSON** w panelu bocznym, aby utworzyć kopię zapasową lub przenieść dane. Import zastępuje obecne oferty i kryteria.
