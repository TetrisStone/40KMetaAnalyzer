# 40k Meta- & Mathhammer-Analyzer (11. Edition)

Ein lokales, privates Analyse-Werkzeug für **Warhammer 40.000 (11. Edition)**, das exakte wahrscheinlichkeitstheoretische Kampfberechnungen (**Mathhammer**) mit realen **Turnier-Meta-Daten** verknüpft.

Ziel des Projekts ist es, Einheiten nicht nur nach Bauchgefühl oder rohen Profilwerten zu bewerten, sondern transparent und reproduzierbar zu beantworten:
- Wie viel Schaden macht eine Einheit (und jede ihrer Waffen-Varianten) pro investiertem Punkt?
- Wie viel gegnerische Feuerkraft braucht es, um sie auszuschalten?
- Welche Einheiten sind als **Allrounder** stark, weil sie beides gut verbinden (z. B. *Deathwing Knights*, *Redemptor Dreadnought*)?
- Wie schneiden diese Einheiten im echten Turnier-Meta ab – und wo gibt es **Sleeper** (mathematisch stark, aber selten gespielt) oder **Utility-Einheiten** (oft gespielt trotz niedrigem Profil-Output)?

---

## Inhaltsverzeichnis

1. [Funktionen im Überblick](#funktionen-im-überblick)
2. [Rechenmethodik – Wie wird gerechnet und warum genau so?](#rechenmethodik--wie-wird-gerechnet-und-warum-genau-so)
   - [Deterministische Würfel- & Markov-Engine](#1-deterministische-würfel--markov-engine-statt-monte-carlo)
   - [Regelbasis der 11. Edition](#2-regelbasis-der-11-edition)
   - [Schaden (Angriff) & Ziel-Gewichtung](#3-schaden-angriff--ziel-gewichtung)
   - [Haltbarkeit (Gegenrichtung)](#4-haltbarkeit-gegenrichtung)
   - [Gesamt-Rangliste (Kombi-Score / Lanchester-Prinzip)](#5-gesamt-rangliste-kombi-score--lanchester-prinzip)
   - [Waffen-Varianten & 11.-Edition-Ausrüstungskosten](#6-waffen-varianten--11-edition-ausrüstungskosten)
   - [Abilities & Attached Leader (Trupp-Kombinationen)](#7-abilities--attached-leader-trupp-kombinationen)
   - [Turnier-Meta-Statistik (Empirical Bayes, Beta-CI, Lift)](#8-turnier-meta-statistik-empirical-bayes-beta-ci-lift)
   - [Fehlbewertungs-Analyse (Mispricing / OLS-Regression)](#9-fehlbewertungs-analyse-mispricing--ols-regression)
3. [Datenquellen, Datenschutz & Rechtliches](#datenquellen-datenschutz--rechtliches)
4. [Technischer Aufbau & lokaler Start](#technischer-aufbau--lokaler-start)

---

## Funktionen im Überblick

- **Rangliste (`Ranking`)**:
  - Drei Bewertungsmodi: **Schaden (Angriff)**, **Haltbarkeit** und **Gesamt (Kombi)** – jeweils umschaltbar zwischen **Pro Punkt** (Effizienz) und **Absolut**.
  - **Mehrere Waffen-Varianten gleichzeitig (`+ Varianten`)**: Zeigt alternative Schussmodi (z. B. *Superfrag* vs. *Superkrak*, *Standard* vs. *Supercharge*) sowie bepreiste Ausrüstungs-Upgrades der 11. Edition direkt als eigene Einträge inklusive korrekter Punktkosten.
  - **Umschaltbare Abilities (`Aus | Passiv | Alle`)**: Strukturiert geparste Einheiten- und Leader-Fähigkeiten (z. B. *−1 Schaden*, *−1 Verwunden bei S>T*, *Stealth*, *4++ Retter*, *Sustained/Lethal Hits*, *Lance*) lassen sich global in der Rangliste und einzeln pro Fähigkeit auf der Detailseite ein- und ausschalten.
  - **Attached Leader direkt in der Rangliste & Detailansicht**:
    - Per **+ Leader**-Mehrfachauswahl direkt in jeder Zeile einer anführbaren Einheit beliebige legale Leader auswählen – jede Auswahl erscheint sofort als eigene Kombi-Zeile (`Einheit + Leader`) in der Rangliste.
    - Über den fraktionsweiten Schalter **+ Alle Leader** alle legalen `Einheit × Leader`-Kombinationen der gewählten Fraktion auf einmal einblenden.
    - Auf der Detailseite mit **Solo vs. mit Leader**-Direktvergleich und Möglichkeit zum dauerhaften Speichern als Variante.
  - **Multi-Select-Filter** für Einheiten-Keywords (*Infantry, Mounted, Vehicle, Monster, …*), Fraktionen sowie bei Space Marines zusätzlich nach Orden/Sub-Fraktion (*Dark Angels, Blood Angels, Space Wolves, …*).
  - **Modifikatoren- & Kontext-Simulator** (+1/-1 BS/WS, Hit/Wound, Rerolls, Lethal/Sustained/Devastating, Cover, Half Range, Heavy usw.) mit direktem **Rang-Delta** gegenüber dem ungebufften Grundprofil.
- **Einheiten-Detailansicht (`Unit Detail`)**:
  - Vollständige Aufschlüsselung je Waffe, inkl. optionaler/alternativer Waffen und individueller Stückzahl-Anpassung.
  - Individuelle Ein/Aus-Schalter für jede Kampffähigkeit der Einheit und des angehängten Leaders sowie Live-Vergleich **Solo vs. mit Leader**.
  - Live-Berechnung der 11.-Edition-Ausrüstungskosten, Effizienz gegen alle 11 Ziel-Archetypen, Kill-Wahrscheinlichkeitsverteilung und Wipe-Chance.
  - **Eigene Varianten speichern**: Individuelle Wunsch-Loadouts (optional inklusive festem Leader) können benannt, lokal in SQLite gespeichert und direkt in der Rangliste mitverglichen werden.
- **Turnier-Meta (`Meta`)**:
  - Auswertung importierter Turniere (Usage Rate, Undefeated Rate, Empirical-Bayes Win-Delta mit 90%-Konfidenzintervall, wöchentliche Trends).
  - **Synergie-Analyse (Ko-Okkurrenz / Lift)** und **5×5 Force-Disposition-Matchup-Matrix**.
- **Battle Test (`Battle Test`)** – Liste ohne Figuren auf dem Tisch ausprobieren, Einstieg über den Knopf **Battle Test** im Listen-Check:
  - Alle **45 offiziellen Turnier-Layouts** der 11. Edition; zu den beiden Force Dispositions stehen immer genau die drei passenden Layouts A/B/C zur Wahl. Gelände (Dense/Light), Aufstellungszonen, Territorien, Missionsziele und die gedruckten Maße sind einblendbar.
  - Jedes Modell ist eine eigene Base in Originalgröße (rund, oval, Hüllen-Umriss). Gegner kommen per Suche aus den importierten Turnierlisten.
  - Neue Listen und Reserven stehen in **Ablagen neben dem Tisch** (eigene links, Gegner rechts) und werden als ganze Einheit aufs Feld gezogen oder automatisch aufgestellt.
  - **Automatisch aufstellen** nutzt die Rollen aus dem Listen-Check und rechnet immer mit dem zweiten Zug: Bewertet wird, wie viel der gegnerischen Zone einen Platz sieht (sofort und nach 8″ Bewegung), dazu Schusslinie nach normaler Bewegung, Weg zu Zentrum und Expansion, Home-Ziel und Screening. Infiltrators stehen vor der Zone, langsame Einheiten mit Deep Strike bleiben in Reserve (höchstens 50 % der Punkte). Der Grund für den Platz steht im Datasheet („Warum hier“) und unter der angeklickten Einheit.
  - **Rollen** je Einheit im Datasheet und in der Einheitenliste: Rolle aus dem Listen-Check, verlässliche Schadensziele (Masse, Elite, Panzer), mögliche Aufgaben, Preisklasse (Runner bis Headliner) und OC der ganzen Einheit.
  - **Tipps** mit einem Steckbrief der Gegnerliste (Infiltrators, Deep Strike, Reaktionen, Torrent …) und einer Aufstellungs-Checkliste für die 11. Edition.
  - **Sicht** nach Kernregeln (Obscuring, Solid, Hidden 15″, Deckung), **Bewegungs-, Schuss- und Charge-Bedrohung** mit zuschaltbarem Advance.
  - Eigene Modelle wählen, gegnerische Einheit antippen: Die Kampf-Engine rechnet mit Reichweite, halber Reichweite, Sicht und Deckung aus der Position. Angriffe lassen sich auswürfeln und der Schaden übernehmen.
  - Spielstände speichern, Rückgängig, Messen, freier Würfelsimulator.
- **Fehlbewertung (`Mispricing`)**:
  - Scatterplot & lineare Regression zwischen rechnerischem Profilwert und tatsächlicher Turnier-Usage zur Identifikation von *Sleepern* und *Utility-Picks*.
- **Datenpflege (`Data Care`)**:
  - Import & Rebuild von Wahapedia-CSV-Snapshots, Turnierlisten-Import (Tabletop Herald), Punktevergleich zwischen Snapshots und Übersicht über Parse-Auffälligkeiten.

---

## Rechenmethodik – Wie wird gerechnet und warum genau so?

### 1. Deterministische Würfel- & Markov-Engine (statt Monte Carlo)

Alle Kampfberechnungen arbeiten mit **exakten diskreten Wahrscheinlichkeitsverteilungen** (Faltung / `compoundDist`, Binomialverteilungen und Markov-Zustandsübergängen für Multi-Wound-Modelle) statt zufälliger Monte-Carlo-Simulationen.

**Warum?**
- **Kein Zufallsrauschen**: Zwei Einheiten mit 34,2 % und 34,5 % Effizienz springen nicht bei jedem Reload hin und her.
- **Exakter Overkill-Verlust**: Wenn eine Waffe mit Schaden `D6+1` auf Modelle mit 2 Lebenspunkten schießt, verfallen überschüssige Schadenspunkte pro Modell. Ein naiver Erwartungswert (`Schaden / W`) überschätzt die Kills bei Multi-Wound-Modellen massiv. Die Markov-Kette modelliert den exakten Rest-LP-Zustand des aktuell verwundeten Modells und liefert neben dem Erwartungswert auch die vollständige **Kill-Verteilung** und die exakte **Wipe-Wahrscheinlichkeit**.
- **Geschwindigkeit**: Selbst komplette Fraktions-Ranglisten mit hunderten Einheiten und Varianten werden in Millisekunden neu berechnet, sobald ein Modifikator umgeschaltet wird.

---

### 2. Regelbasis der 11. Edition

Die zentralen Regelschalter sind zentral in `src/engine/rules.ts` (`DEFAULT_11TH_RULES`) hinterlegt:

| Regelbereich | Umsetzung in der Engine |
| :--- | :--- |
| **BS / WS (Characteristic)** | Modifikatoren auf den Profilwert (z. B. Cover −1 BS, Plunging Fire +1 BS) stapeln **unbegrenzt** (`SKILL_MOD_CAPPED = false`), können aber nie besser als **2+** werden (`SKILL_BEST = 2`). |
| **Hit- & Wound-Würfe** | Alle Wurf-Modifikatoren werden zuerst summiert und die Summe anschließend auf **±1** begrenzt (`HIT_WOUND_MOD_CAP = 1`). Unmodifizierte 1 verfehlt immer, 6 trifft/verwundet immer. |
| **Cover & Stealth (11. Ed.)** | Cover gibt in der 11. Edition **−1 BS** (keinen Rüstungswurf-Bonus); Stealth gewährt Cover und stapelt nicht doppelt damit. |
| **Rüstungswürfe (Save)** | Datasheet-Save nie besser als 2+ (`SAVE_CHAR_BEST = 2`); AP- und Save-Modifikatoren sind nach oben unbegrenzt (`SAVE_ROLL_MOD_CAP = null`, d. h. 7+/8+ rechnerisch möglich, falls kein Invulnerable Save greift). |
| **Damage Reduction** | Reduziert Schaden nie unter **1** (`DAMAGE_MIN = 1`) und wirkt auch gegen Mortal Wounds aus *Devastating Wounds* (`DR_APPLIES_TO_DEV_WOUNDS = true`). |
| **Devastating Wounds** | Verursachen Schaden an max. 1 Modell pro Critical Wound, Überschuss verfällt (`DEV_WOUNDS_SPILL = false`). |
| **Lethal Hits (optional)** | In der 11. Edition sind *Lethal Hits* optional (`LETHAL_HITS_OPTIONAL = true`). Da ein automatischer Treffer-Wund-Übergang *Devastating Wounds* oder *Anti-X* blockieren kann, berechnet die Engine **beide Pfade** (mit und ohne Lethal Hits) und wählt automatisch den mathematisch stärkeren. |
| **Weitere Keywords** | *Sustained Hits*, *Twin-Linked*, *Rapid Fire*, *Melta*, *Blast*, *Torrent*, *Anti-X*, *Lance*, *Heavy* (bei ≤ 3" Bewegung), *Indirect Fire* (inkl. Spotter-Logik), *Cleave X*, *Feel No Pain*. |

---

### 3. Schaden (Angriff) & Ziel-Gewichtung

#### Kennzahlen
- **Erwarteter Schaden / Modelle / zerstörte Punkte**: `E[pts_killed] = E[models_killed] × Punkte_pro_Modell` (bei Ein-Modell-Zielen wie Panzern anteilig über zerstörte Lebenspunkte gewichtet, wenn das Ziel nicht in einer Aktivierung fällt).
- **Effizienz (Pro Punkt)**:
  $$\text{Effizienz} = \frac{E[\text{zerstörte Punkte}]}{\text{eigene Einheitenpunkte}}$$
  Ein Wert von **50 %** bedeutet: Die Einheit vernichtet in einer durchschnittlichen Kampfphase gegnerische Modelle im Wert der Hälfte ihrer eigenen Punktkosten.

**Warum „zerstörte Punkte pro eigenem Punkt“ statt „Schaden pro Punkt“?**
10 Schaden gegen eine 6,5-Pkt-Horde sind spielentscheidend weniger wert als 10 Schaden gegen 36-Pkt-Terminatoren oder einen Kampfpanzer. Erst die Umrechnung in **zerstörte gegnerische Punkte** macht Anti-Horde-, Anti-Elite- und Anti-Tank-Waffen auf derselben Skala vergleichbar.

#### Die 11 Ziel-Archetypen
Standardmäßig wird jede Einheit über ein breites Spektrum aus 11 Referenzprofilen bewertet:
- `T3 / W1 / 5+` Horde (10 Modelle, 6,5 Pkt/Mod)
- `T3 / W1 / 4+` Skirmisher (10 Modelle, 9 Pkt/Mod)
- `T4 / W2 / 3+` MEQ (5 Modelle, 16 Pkt/Mod)
- `T5 / W3 / 2+ 4++` Elite Terminator (5 Modelle, 36 Pkt/Mod)
- `T6 / W3 / 3+` Heavy Infantry / Gravis (6 Modelle, 32 Pkt/Mod)
- `T5 / W3 / 3+ 4++` Bikes & Kavallerie (6 Modelle, 28 Pkt/Mod)
- `T9 / W10 / 3+` Transporter / Läufer (95 Pkt)
- `T10 / W12 / 3+ 4++` Monster (165 Pkt)
- `T10 / W12 / 2+` Kampfpanzer (185 Pkt)
- `T11 / W16 / 2+ 5++` Schweres Fahrzeug (225 Pkt)
- `T12 / W22 / 3+ 5++` Super-Heavy / Knight (390 Pkt)

#### Gewichtung: „Gleich“ vs. „Nach Meta“ vs. „Manuell“
- **Gleich**: Jeder der 11 Archetypen zählt exakt gleich stark (`1/11 ≈ 9,1 %`). Gut für einen neutralen Allround-Vergleich ohne Turnier-Bias.
- **Nach Meta**: Die Gewichte werden automatisch aus den importierten Turnierlisten abgeleitet – jede Einheit in realen Turnierlisten wird ihrem nächstliegenden Ziel-Archetyp zugeordnet. Wenn im aktuellen Turnier-Meta z. B. viele `T4 MEQ` und `T10 Fahrzeuge` gespielt werden, zählen diese Ziele entsprechend stärker.
- **Manuell**: Eigene Prozentgewichte pro Archetyp (dauerhaft in SQLite speicherbar).

---

### 4. Haltbarkeit (Gegenrichtung)

Um die Defensive objektiv messbar zu machen, kehrt die Engine die Blickrichtung um und beschießt/attackiert jede Einheit mit **4 standardisierten 100-Punkte-Referenzangreifern** (je 25 % Gewicht im Modus *Alle Referenzangreifer* oder einzeln wählbar):

1. **Anti-Infantry**: 20× S4, AP−1, D1, BS 3+ (100 Pkt)
2. **Anti-Elite**: 8× S8, AP−2, D2, BS 3+ (100 Pkt)
3. **Anti-Tank**: 3× S12, AP−3, D6+1, BS 3+ (100 Pkt)
4. **Heavy Melee**: 12× S6, AP−2, D2, WS 3+ (100 Pkt)

#### Kennzahlen
- **Benötigte Angreifer-Punkte (`durabilityPtsToKill`)**: Wie viele Punkte dieses Referenzangreifers nötig sind, um die Einheit im Erwartungswert komplett auszuschalten:
  $$\text{PtsToKill} = \frac{100}{\text{zerstörter Einheitenanteil pro 100-Pkt-Salve}}$$
- **Haltbarkeit pro Punkt (`durabilityPerPt`)**:
  $$\text{Haltbarkeit / Pkt} = \frac{\text{PtsToKill}}{\text{eigene Einheitenpunkte}}$$
  Ein Wert von **3,6×** bedeutet: Der Gegner muss im Schnitt das 3,6-Fache der eigenen Punktkosten an Feuerkraft aufbringen, um die Einheit in einer Phase abzuräumen.

**Warum nicht einfach „Lebenspunkte pro Punkt“?**
Rohe LP ignorieren Widerstand (`T`), Rüstung (`2+` vs. `5+`), Rettungswürfe (`4++`), *Feel No Pain*, *Damage Reduction* und Overkill-Verluste (z. B. `W3` gegen `D2`-Waffen). Durch den Beschuss gegen vier reale Waffenklassen werden genau diese Breakpoints realistisch abgebildet.

---

### 5. Gesamt-Rangliste (Kombi-Score / Lanchester-Prinzip)

Viele starke Warhammer-Einheiten (z. B. *Deathwing Knights* oder *Redemptor Dreadnoughts*) stehen weder bei reinem Schaden pro Punkt noch bei reiner Haltbarkeit pro Punkt ganz oben – sie dominieren das Spiel, weil sie **beides gleichzeitig auf hohem Niveau** liefern.

Dafür nutzt der Modus **Gesamt (Kombi)** das **gewichtete geometrische Mittel** (abgeleitet aus dem **Lanchester-Quadratgesetz**, wonach Kampfkraft proportional zu $\text{Angriffsleistung} \times \text{Überlebensdauer}$ skaliert):

- **Pro Punkt (Allrounder-Effizienz)**:
  $$\text{Kombi}_{\text{pro Pkt}} = \text{Effizienz}^{w} \cdot \text{Haltbarkeit/Pkt}^{(1 - w)}$$
- **Absolut (Allrounder-Schlagkraft)**:
  $$\text{Kombi}_{\text{abs}} = E[\text{zerstörte Pkt}]^{w} \cdot \text{PtsToKill}^{(1 - w)}$$

Dabei ist $w \in [0{,}10;\; 0{,}90]$ das frei wählbare Angriffsgewicht (Standard $w = 0{,}50$, Schnellwahl: **30/70 Tanky**, **50/50 Allrounder**, **70/30 Aggro**).

**Warum multiplikativ (geometrisches Mittel) statt einer Addition?**
1. **Skalen-Unabhängigkeit**: Angriffseffizienz bewegt sich typischerweise um `0,25–0,60`, Haltbarkeit pro Punkt dagegen um `2,0–6,0`. Eine einfache Addition würde die größere Zahl (Haltbarkeit) automatisch dominieren lassen. Beim Produkt spielt die Skalierung keine Rolle für die Rangfolge.
2. **Belohnt echte Allrounder und bestraft Extreme**: Eine „Glaskanone“ (Schaden 100 %, Haltbarkeit 0,2×) oder ein reiner „Papp-Blocker“ (Schaden 2 %, Haltbarkeit 8×) fällt im geometrischen Mittel stark ab, während eine ausgewogene Einheit wie *Deathwing Knights* oder ein *Redemptor Dreadnought* deutlich nach oben rückt.
3. **Mathematische Konsistenz**: Es gilt exakt
   $$\frac{\text{Kombi}_{\text{abs}}}{\text{Punkte}} = \text{Kombi}_{\text{pro Pkt}}$$
   weil $(\frac{A}{P})^w \cdot (\frac{D}{P})^{1-w} = \frac{A^w \cdot D^{1-w}}{P}$ gilt.

---

### 6. Waffen-Varianten & 11.-Edition-Ausrüstungskosten

In der 11. Edition kosten bestimmte Waffen-Upgrades wieder zusätzliche Punkte (aus `Datasheets_models_cost.csv` als `per <Waffe>`-Zeilen in die Tabelle `wargear_costs` importiert). Gleichzeitig haben viele Einheiten alternative Schussmodi oder Hauptwaffen, die das Profil dramatisch verändern.

Wenn **+ Varianten** aktiv ist, erzeugt die Engine zusätzlich zum Standard-Loadout automatisch sinnvolle Vergleichs-Varianten:
- **Alternative Schuss-/Nahkampfmodi**: z. B. *Superfrag* ↔ *Superkrak*, *Standard* ↔ *Supercharge*, *Strike* ↔ *Sweep*.
- **Bepreiste 11.-Edition-Waffen-Upgrades**:
  - Ist die Upgrade-Waffe nicht im Standard-Loadout, wird eine Variante inkl. Punktaufschlag erzeugt (z. B. *Redemptor Dreadnought*: Gatling **170 Pkt** vs. *Macro Plasma Incinerator* **180 Pkt (+10)**; *Desolation Squad*: *Superfrag* **140 Pkt** vs. *Superkrak* **140 Pkt** vs. *Vengor Launcher* **145 Pkt (+5)**).
  - Ist die Upgrade-Waffe bereits im Standard-Loadout (z. B. *Repulsor Executioner* mit *Heavy Laser Destroyer* **270 Pkt (+10)**), wird automatisch die kostenfreie Hauptalternative (*Macro Plasma Incinerator* für **260 Pkt**) erzeugt.
- **Alternative Trupp-Nahkampfwaffen**: z. B. *Deathwing Knights* (*Mace of Absolution* vs. *Power Weapon*).
- **Doppelzählungs-Schutz**: Mehrfachprofile derselben Waffe (z. B. *Standard* und *Supercharge*) werden punktemäßig nicht doppelt berechnet.
- **Eigene Varianten**: Über **Als Variante speichern** auf der Einheiten-Detailseite können beliebige eigene Bewaffnungen (optional mit manuellem Punkte-Override) dauerhaft in `unit_variants` gespeichert werden.

---

### 7. Abilities & Attached Leader (Trupp-Kombinationen)

#### Strukturierte Abilities (ohne Regeltexte)
Beim Snapshot-Rebuild extrahiert der Importer aus `Datasheets_abilities.csv` und `Abilities.csv` ausschließlich **strukturierte numerische Kampfeffekte** (keine geschützten Regeltexte) und teilt sie in drei Timing-Kategorien ein:
- **Passiv (`always`)**: Immer aktiv (z. B. *Deathwing Knights: Inner Circle −1 Schaden*, *Redemptor Dreadnought: Duty Eternal −1 Verwunden bei S>T*, *Stealth*, *Feel No Pain X+*, *Azrael: Sustained Hits 1 & 4++ Retter*, *Lieutenant: Lethal Hits [Nicht-Fzg/Mon]*).
- **Situativ (`conditional`)**: Bedingungsabhängig (z. B. *Lance / +1 Wound im Charge*, Boni auf Missionszielen oder gegen bestimmte Zieltypen).
- **1× pro Spiel (`once_per_battle`)**: Einmalige Burst-Fähigkeiten (z. B. *Captain: Finest Hour +3 A & Devastating Wounds*).

Zusätzlich unterscheidet die Engine strikt nach **Wirkungsbereich (`unit` vs. `model`)**, **Phase (`ranged` / `melee` / `all`)** und **Zielbedingung (`S > T`, `Nicht-Fzg/Mon`, `Fzg/Mon`, `Infantry`)**. In der Rangliste steuert der 3-Stufen-Schalter **Abilities: Aus | Passiv | Alle** die Auswertung; auf der Detailseite lässt sich jede Fähigkeit einzeln per Checkbox umschalten.

#### Attached Leader (offizielle 11.-Edition-Zuordnungen)
Die legalen Leader-Bodyguard-Paare werden aus `Datasheets_leader.csv` importiert. Wird einer Einheit ein Leader angeschlossen, berechnet die Engine exakt:
1. **Gesamtpunkte**: $\text{Punkte}_{\text{gesamt}} = \text{Bodyguard-Punkte} + \text{Leader-Punkte}$.
2. **Angriff**: Eigene Waffen des Leaders werden addiert; `unit`-Abilities des Leaders wirken auf den gesamten Trupp, während `model`-Abilities (z. B. *Finest Hour* oder ein *Storm Shield 4++*) nur auf den Leader selbst wirken.
3. **2-stufige Haltbarkeit**: Gemäß 11.-Edition-Regeln muss der Gegner zuerst den Bodyguard-Trupp (inkl. truppweiter Defensiv-Buffs des Leaders, z. B. *Azraels 4++ Retter*) ausschalten und anschließend den Leader gegen dessen eigenes Profil:
   $$\text{PtsToKill}_{\text{kombi}} = \text{PtsToKill}_{\text{Bodyguard + Trupp-Buffs}} + \text{PtsToKill}_{\text{Leader}}$$

---

### 8. Turnier-Meta-Statistik (Empirical Bayes, Beta-CI, Lift)

Turnierdaten haben oft stark unterschiedliche Stichprobengrößen (eine Einheit mit 4 Spielen und 75 % Winrate ist kaum aussagekräftig). Deshalb nutzt `src/analytics/meta.ts` statistisch robuste Verfahren:

- **Empirical-Bayes-Shrinkage (Win-Delta)**:
  $$\hat{p}_{\text{shrunk}} = \frac{\text{Siege} + k \cdot p_0}{\text{Spiele} + k}, \qquad \text{Win-Delta} = \hat{p}_{\text{shrunk}} - p_0$$
  mit Fraktions-Basis-Winrate $p_0$ (Unentschieden = 0,5) und Prior-Stärke $k = 30$ (`SHRINKAGE_K`).
  - **Warum?** Einheiten mit wenigen Spielen werden Richtung Fraktionsdurchschnitt gezogen; erst bei belastbarer Spielanzahl schlägt sich ein echtes Plus/Minus im Win-Delta nieder.
- **90 %-Konfidenzintervall (Beta-Posterior)**: Exakte Quantile (5 % / 95 %) der Beta-Posterior-Verteilung $\text{Beta}(\text{Siege} + k p_0 + 1,\; \text{Niederlagen} + k(1-p_0) + 1)$ per unvollständiger Beta-Funktion und Bisektion.
- **Ko-Okkurrenz / Synergie (Lift)**:
  $$\text{Lift}(A, B) = \frac{P(A \cap B)}{P(A) \cdot P(B)}$$
  (ab mindestens `MIN_COOCCURRENCE_LISTS = 10` gemeinsamen Listen). Ein Lift > 1 bedeutet, dass zwei Einheiten überzufällig oft gemeinsam gespielt werden (z. B. Leader + Bodyguard oder Kombo-Paare).
- **Force Dispositions**: Auswertung der 5 Dispositions (*Take and Hold, Purge the Foe, Disruption, Reconnaissance, Priority Assets*) inklusive vollständiger 5×5-Matchup-Matrix (Winrate & durchschnittliche VP-Differenz).

---

### 9. Fehlbewertungs-Analyse (Mispricing / OLS-Regression)

Um mathematische Stärke und echte Turnier-Praxis gegenüberzustellen, schätzt das Tool eine **multiple lineare Regression (OLS)** mit minimaler Ridge-Regularisierung ($10^{-6}$ zur numerischen Stabilität):

$$\widehat{\text{Usage}} = \beta_0 + \beta_1 \cdot \text{Effizienz} + \beta_2 \cdot \text{Haltbarkeit/Pkt} + \beta_3 \cdot \text{OC} + \beta_4 \cdot \text{Bewegung}$$

Das **Residuum** ($\text{tatsächliche Usage} - \widehat{\text{Usage}}$) trennt zwei spannende Kategorien:
- **Stark negative Residuen („Sleeper“)**: Rechnerisch sehr effizient, aber im Turnier-Meta (noch) kaum gespielt – Kandidaten für Geheimtipps oder Listen-Experimente.
- **Stark positive Residuen („Intangibles / Utility“)**: Werden deutlich häufiger gespielt, als ihr reines Kampfprofil erklärt – typischerweise wegen starker Mission-Play-Regeln, Auren, Deep Strike, Infiltrate oder Scoring-Fähigkeiten.

---

## Datenquellen, Datenschutz & Rechtliches

- **Datasheets & Punktkosten**: Lokale Wahapedia-CSV-Snapshots unter `data/raw/wahapedia/<SNAPSHOT>/` (`Factions.csv`, `Datasheets.csv`, `Datasheets_models.csv`, `Datasheets_models_cost.csv`, `Datasheets_wargear.csv`, `Datasheets_keywords.csv`, `Datasheets_abilities.csv`, `Abilities.csv`, `Datasheets_leader.csv`, `Datasheets_options.csv`).
- **Turnierdaten**: Import über Tabletop Herald (Archivierung unter `data/raw/herald/`). Zugangsdaten werden ausschließlich serverseitig über Umgebungsvariablen verwendet.
- **Datenschutz**: Spielernamen aus Turnierdaten werden beim Import sofort mit **SHA-256 + lokalem Salt (`PLAYER_HASH_SALT`)** pseudonymisiert; Klarnamen landen nicht in der Datenbank.
- **Keine geschützten Regeltexte**: Es werden ausschließlich strukturierte Zahlenwerte, Profil-Keywords und Fähigkeiten-Namen gespeichert – keine Fluff- oder Regeltexte. Die Missionszusammenfassungen im Battle Test sind freie Umschreibungen aus 40kdc-data.
- **Battle-Test-Karten** (`src/battlefield/data/layouts.json`): Koordinaten aus dem Games-Workshop-*Event Companion* v1.4 (09.12.2026), S. 9–53, in Zoll auf 44″ × 60″. Alle 680 gedruckten Geländemaße sind mitgespeichert und werden von `npm test` geprüft (99,7 % auf 1 mm, größte Abweichung 2,2 mm auf S. 39, wo sich die gedruckten Maße nicht exakt vereinen lassen). Nicht bemaßte Teile (Wände, Barrikaden) sind aus der Zeichnung übernommen, Genauigkeit etwa 1–2 mm.
- **Base-Größen** stehen im Wahapedia-Snapshot. `src/battlefield/data/unitGeometry.json` ergänzt Hüllen-Umrisse, Truppzusammensetzungen und geschätzte Maße für Modelle ohne Angabe ([40kdc-data](https://40kdc.alpacasoft.dev), CC BY 4.0, umgewandelt).

---

## Technischer Aufbau & lokaler Start

### Tech-Stack
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, Recharts, Lucide Icons
- **Backend**: Express (`server.ts`) mit Vite-Middleware im Entwicklungsmodus
- **Datenbank**: Lokales SQLite (`better-sqlite3`) in `data/40k.sqlite`

### Wichtige Verzeichnisse
- `server.ts` – Express-API (Bootstrap, Import/Rebuild, Varianten-CRUD, Zielgewichte)
- `src/engine/` – Deterministische Würfel- (`dice.ts`), Regel- (`rules.ts`) und Kampf-Engine (`crunch.ts`)
- `src/analytics/` – Mathhammer-, Varianten- & Ranking-Logik (`mathhammer.ts`) sowie Meta- & Mispricing-Statistik (`meta.ts`)
- `src/battlefield/` – Karten, Bases, Sichtlinien, Aufstellung und Angriffsauswertung des Battle Test
- `src/server/` – SQLite-Schema & Queries (`db.ts`), CSV-/Turnier-Importer (`importers.ts`)
- `src/components/` – Benutzeroberfläche (`RankingView`, `UnitDetailView`, `MetaView`, `MispricingView`, `DataCareView`)

### Konfiguration & Befehle

Umgebungsvariablen (siehe `.env.example`):
- `HERALD_USER` / `HERALD_PASS` – Optional: Login für authentifizierte Armeelisten-Downloads
- `PLAYER_HASH_SALT` – Lokaler Salt für die SHA-256-Spieler-Pseudonymisierung

```bash
# Entwicklungsserver starten (Port 3000)
npm run dev

# Typprüfung / Lint
npm run lint

# Engine-, Karten- und Sichtlinien-Tests
npm test

# Produktions-Build erstellen
npm run build

# Statischen Daten-Snapshot für Android-PWA / GitHub Pages exportieren
npm run export:static

# Kompletter GitHub-Pages-PWA-Build (exportiert Daten + baut dist/)
npm run build:pages
```

---

## Nutzung auf Android (Offline-PWA & GitHub Pages)

Die App ist als **Progressive Web App (PWA)** eingerichtet und kann direkt ohne `localhost` und auch **komplett offline am Spieltisch** auf dem Android-Smartphone genutzt werden.

1. **Daten am PC pflegen**: Wahapedia-Snapshots und Tabletop-Herald-Turniere wie gewohnt unter `npm run dev` aktualisieren.
2. **Snapshot exportieren & pushen**:
   ```bash
   npm run export:static
   git add public/static-bootstrap.json
   git commit -m "Daten-Snapshot aktualisiert"
   git push
   ```
   Der enthaltene GitHub-Actions-Workflow (`.github/workflows/deploy-pages.yml`) baut die App automatisch und veröffentlicht sie auf **GitHub Pages** (einmalig im Repository unter *Settings → Pages → Source: GitHub Actions* aktivieren).
3. **Auf Android installieren**: Die GitHub-Pages-URL in Chrome öffnen und oben rechts (oder im Menü) auf **App installieren** tippen. Danach startet die App wie eine native App im Vollbildmodus vom Startbildschirm – alle Datasheets, Meta-Daten, Mathhammer-Berechnungen, eigene Varianten und Zielgewichte funktionieren dauerhaft lokal auf dem Handy.

