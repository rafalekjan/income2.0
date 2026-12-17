# Income2

Aplikacja do śledzenia dochodu z kilku prac (UoP i B2B) — dynamicznie dodawanych
i kończonych — wraz z wyliczeniami wspólnych opłat B2B (ZUS, PIT, VAT).

## Uruchomienie

```
docker compose up --build -d
```

Aplikacja będzie dostępna pod `http://localhost:2003` (port 8000 jest już zajęty
przez projekt `trader_history` na tej maszynie — w razie potrzeby zmień
mapowanie portu w `docker-compose.yml`). Dane trzymane są w pliku
SQLite w katalogu `./data` (mapowanym jako wolumen), więc przetrwają restart
kontenera.

Na NAS-ie: **http://dochody.local** w sieci domowej, **http://pieknynas:2003**
przez Tailscale, czyli z dowolnej sieci.

## Moduły

- **Dochody** — dla każdej pracy i miesiąca:
  - UoP: kwota przelewu netto.
  - B2B: godziny + stawka/h (przychód netto liczony automatycznie, edytowalny)
    oraz checkbox **"Faktura wystawiona"** — dopiero zaznaczenie go liczy dany
    miesiąc do sum i wykresów. Stawka/h jest tu tylko do odczytu — pochodzi z
    **historii stawek** pracy (patrz Ustawienia).
    Praca może też mieć **stałą kwotę netto miesięcznie** zamiast stawki
    godzinowej (np. umowy ryczałtowe) — wtedy godziny/stawka są nieaktywne,
    a przychód netto podpowiada się automatycznie tą kwotą.
  - **Opłaty B2B (ZUS/PIT/VAT)** to osobna, wspólna sekcja per miesiąc — jedna
    kwota dla wszystkich prac B2B naraz (tak jak rozlicza księgowa), z
    checkboxem "zapłacone" i przyciskiem "Przelicz" (podpowiedź na bazie
    ustawień, zawsze można nadpisać ręcznie). Wiersz dotyczy tego samego
    miesiąca co praca/faktura (np. "Wrzesień" = opłaty za wrzesień) — bez
    żadnego przesunięcia; liczą się dopiero gdy w tym miesiącu była
    zafakturowana sprzedaż B2B.
  - Kolumna **Wymiar** pokazuje wymiar czasu pracy w miesiącu (wg Kodeksu
    pracy: 8 h za każdy dzień pn–pt poza świętami, minus 8 h za święto w
    sobotę — oznaczone gwiazdką). Święta liczone są w aplikacji (także
    ruchome, od Wielkanocy; Wigilia od 2025), bez pobierania z sieci. Ta sama
    liczba jest szarą podpowiedzią w pustych polach godzin prac B2B — **Tab**
    ją wpisuje; w miesiącu zmiany stawki podpowiedzi dzielą się na dni przed
    i od zmiany.
  - **Zwroty kosztów** (refaktura, np. wyjazdy): praca B2B z zaznaczonym
    „Zwroty kosztów” w Ustawieniach ma w Dochodach kolumnę „Zwrot”. Kwota
    liczy się do przychodu B2B, dochodu i VAT należnego (koszty wyjazdów
    wpisuj w Wydatkach). Nie wchodzi tylko do podpowiedzi ZUS i PIT.
    Netto zostaje = godziny × stawka.
  - **Telefon** (ekran do 640 px): tabele Dochodów, opłat B2B i Wydatków
    pokazują jeden miesiąc naraz (przełącznik ‹ miesiąc ›), a kolumny
    układają się w listę „etykieta: pole”; prace nieaktywne w tym miesiącu są
    ukryte. Dashboard jest kompaktowy (kafelki 2 w rzędzie, niższe wykresy,
    w tabeli rocznej Rok / Dochód / Śr. miesięczna / Wydatki), Wydatki też
    (kafelki 2 w rzędzie, ciasne wiersze, „z poprzedniego miesiąca” uzupełnia
    miesiąc z przełącznika ‹ ›), Dochody (kafelki, ciasne wiersze) i Ustawienia
    (tylko aktywne prace — zakończone pod „Pokaż zakończone”, pola roku po dwa
    w rzędzie, krótsze tabele). Okna dialogowe są kompaktowe, a przyciski
    „Anuluj”/„Zapisz” zawsze widać na dole. Wszystko siedzi
    w media query — na komputerze nic się nie zmienia.
  - Każda praca ma w tabeli Wpisów własny kolor tła i pionową kreskę
    oddzielającą jej kolumny, żeby pola różnych pracodawców się nie zlewały.
  - Pola dla miesięcy, w których dana praca nie była aktywna, są wyszarzone
    (tylko wizualnie — zawsze można je edytować) i **automatycznie czyszczone**
    z ewentualnych "widmowych" wartości (np. z importu albo sprzed zmiany dat
    pracy), gdy tylko strona je wyrenderuje.
- **Wydatki** — niezależny od Dochodów moduł do pamiętania o rachunkach/
  rozliczeniach, wzorowany na sekcji rachunków domowych z arkusza-źródła.
  Każdy miesiąc to osobna, dowolnie długa lista pozycji (nazwa + kwota +
  checkbox "zapłacone") — pozycje dodaje się i usuwa przyciskiem niezależnie
  w każdym miesiącu (bez sztywnej siatki kategorii). Przycisk "Kopiuj z
  poprzedniego miesiąca" przenosi nazwy i kwoty z miesiąca wcześniej (z
  grudnia poprzedniego roku dla stycznia), zawsze jako niezapłacone — to tylko
  wygoda przy powtarzalnych rachunkach, każdą pozycję można potem dowolnie
  zmienić lub usunąć.
- **Ustawienia** — tu też mieszczą się **Prace** (dodawanie/edycja/kończenie
  prac UoP i B2B, dowolna liczba, w dowolnym momencie). W tabeli prac widać tylko aktualną
  stawkę/h; pełna **historia stawek** jest w oknie edycji pracy ("od
  01.07.2024: 140 zł, od 01.07.2025: 150 zł …", przycisk "Nowa stawka od
  dnia"). Zmiana od 1. dnia działa od tego miesiąca; przy zmianie **w trakcie
  miesiąca** Dochody pokazują w tym miesiącu stawkę jako „stara/nowa” (np.
  135/140) i dwa pola godzin — przed zmianą i od dnia zmiany; kwota netto to
  suma obu części. Dopóki nie wpiszesz godzin po zmianie (albo nie poprawisz
  ręcznie kwoty netto), miesiąc świeci się na czerwono. Nowa stawka jest pełna
  od kolejnego miesiąca. Nowa/zmieniona/usunięta stawka przelicza wpisy do
  następnej zmiany — **poza miesiącami z zaznaczoną fakturą**, które zawsze
  trzymają faktyczną stawkę. Przy pierwszym uruchomieniu historia jest
  jednorazowo odtwarzana z istniejących wpisów (bez zmieniania ich). Dalej są stawki/kwoty
  używane do automatycznych wyliczeń ZUS/PIT/VAT, osobno na każdy rok (bo
  zmieniają się co roku), w tym:
  - ZUS społeczny osobno dla przypadku "bez UoP" i "przy zbiegu z UoP" (gdy w
    danym miesiącu masz równolegle aktywną pracę na etacie, ZUS społeczny od
    B2B zwykle nie jest należny — domyślnie 0 zł).
  - Sposób liczenia PIT: procent dochodu, albo stała kwota miesięczna (np.
    preferencyjna stawka z IP Box).
- **Dashboard** — wykresy i podsumowania roczne/miesięczne ze wszystkich lat.

Zapis w zakładkach Dochody i Wydatki jest automatyczny (po opuszczeniu pola /
zaznaczeniu checkboxa) — potwierdzenie "Zapisano" pojawia się jako
powiadomienie w prawym dolnym rogu i znika samo po 3 sekundach. Prace dodaje
się i edytuje w oknie (przycisk "Dodaj pracę" / ołówek przy pracy).

Interfejs ma jasny, ciemny i systemowy motyw (przełącznik na dole paska
bocznego), a na telefonie nawigacja przenosi się na dolny pasek. Wykresy i
szerokie tabele można powiększyć na cały ekran przyciskiem w rogu karty.

## Ważne założenia dot. wyliczeń

- Wyliczenia ZUS/PIT/VAT to **uproszczone wartości orientacyjne**, bez
  uwzględniania kosztów uzyskania przychodu ani rocznych limitów odliczeń.
  Zweryfikuj je z księgową/księgowym i dostosuj stawki w zakładce Ustawienia —
  każdą wyliczoną kwotę można też nadpisać ręcznie.
- **Wszystko liczy się do jednego, tego samego miesiąca pracy/faktury** —
  przychód (UoP i B2B), VAT należny oraz opłaty ZUS/PIT/VAT. Żadnego
  przesunięcia między miesiącami czy latami — to celowe uproszczenie:
  aplikacja nie próbuje śledzić rzeczywistego terminu zapłaty przez
  klienta/pracodawcę, tylko za jaki miesiąc była praca.
- **Dochód na wykresach = UoP + przychód B2B + VAT należny (pobrany od klienta
  razem z fakturą) − ZUS − PIT − VAT faktycznie zapłacony do US.** Jeśli
  zapłacisz mniej VAT-u niż pobrałeś (np. dzięki odliczeniom z kosztów),
  różnica zostaje jako realny dochód — dlatego kwota VAT w sekcji Opłaty B2B
  to *faktycznie należny do zapłaty* VAT (po odliczeniach), nie automatycznie
  23% przychodu.
- ZUS/PIT/VAT nie są przypisane do konkretnej pracy B2B — jeśli masz kilka
  umów B2B jednocześnie, wpisujesz jedną sumaryczną kwotę miesięcznie (tak jak
  dostajesz ją od księgowej).

## Struktura kodu

- `app/` — backend FastAPI + SQLAlchemy (SQLite):
  - `models.py`, `schemas.py` — model danych i walidacja (miesiąc 1–12),
  - `crud.py` — operacje na bazie,
  - `calculations.py` — podpowiedzi ZUS/PIT/VAT,
  - `reports.py` — agregacje dla Dashboardu (dochód, opłaty, wydatki),
  - `routers/` — cienkie endpointy REST (`deps.py`: wspólne 404),
  - `database.py` — połączenie i lekkie, idempotentne migracje.
- `static/` — frontend bez kroku budowania (moduły ES):
  - `js/main.js` — routing po `#hash`, motyw, inicjalizacja,
  - `js/dashboard.js`, `js/entries.js`, `js/expenses.js`, `js/settings.js` — zakładki,
  - `js/ui.js` (toasty, okna dialogowe, wybór roku, KPI), `js/utils.js`, `js/api.js`, `js/icons.js`.
