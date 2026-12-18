# Verification queue

Everything that waits on Baher, in one place. Claude keeps this file current while building.
Work from the top. Tick an item by telling Claude its ID and your answer; Claude records it and removes it here.

Last updated: 2026-12-18 (Milestone 5.1–5.4).

## A. Blank values (results that use them are blocked)

| ID | Code key | What | Where to look |
| --- | --- | --- | --- |
| A1 | `sawnLumber.part9MinBearing.beams` | Minimum bearing length for beams (mm) | OBC Div. B 9.23.8.1 (to confirm) |
| A2 | `sawnLumber.part9MinBearing.joists` | Minimum bearing length for joists (mm) | OBC Div. B Part 9 (clause to confirm) |
| A3 | `snow.characteristicLengthRule` | How to compute the roof characteristic length lc (the limit lc ≤ 70/Cw² is filled) | OBC Div. B 4.1.6.2 |
| A4 | Project input | Floor, roof and wall dead loads (kPa), with source | Your own takeoff, per project |

## B. Unverified values in use (results show UNVERIFIED; a report cannot be final)

| ID | Code key | Seed value | Where to look |
| --- | --- | --- | --- |
| B0 | CSA O86:24 | Selected by Baher for Spanwise. Verify applicability to the project separately. | OBC Div. B Table 1.3.1.2 and applicable amendments |
| B1 | `loads.liveResidential` | 1.9 kPa (dwelling) | OBC Div. B Table 4.1.5.3 |
| B2 | `loads.woodDensity` | 5.0 kN/m³ | Assumption, not a code value: confirm or replace |
| B3 | `loadDuration.*` | KD standard 1.0, permanent 0.65, KD = 1 − 0.5 log(PL/PS) ≥ 0.65 | CSA O86 5.3.2 |
| B4 | `resistanceFactors.*` | φ bending 0.9, shear 0.9, compression 0.8, bearing 0.8 | CSA O86 6.5.4.1, 6.5.5.2, 6.5.6.2, 6.5.7 |
| B5 | `sawnLumber.plyThickness`, `sawnLumber.depths` | 38 mm; 89/140/184/235/286 mm | CSA O141 dressed sizes |
| B6 | `sawnLumber.specifiedStrengths` | SPF and D.Fir-L, No.1/No.2 and Select Structural | CSA O86 Table 6.3.1A (check the category: joists and planks) |
| B7 | `sawnLumber.sizeFactorBendingShear` | KZ by depth, one table for bending and shear | CSA O86 Table 6.4.5 |
| B8 | `sawnLumber.systemFactorBuiltUp` | **1.0 placeholder** (no credit) | CSA O86 Table 6.4.4 |
| B9 | `sawnLumber.columnSizeFactor`, `columnStabilityConstant`, `columnSlendernessMax` | KZc = 6.3(dL)^-0.13 ≤ 1.3; 35; Cc ≤ 50 | CSA O86 6.5.6.2 |
| B10 | `sawnLumber.builtUpColumnFactor` | **0.6 placeholder** — built-up post sizing excluded pending verification for nailed built-up posts | CSA O86 6.5.6.4 |
| B11 | `sawnLumber.bearingFactorKB`, `bearingSizeFactorKZcp` | 1.0 and 1.0 (conservative) | CSA O86 6.5.7 |
| B12 | `sawnLumber.serviceConditionKS`, `treatmentFactorKT` | 1.0 (dry, untreated) | CSA O86 service condition and treatment tables |
| B14 | `serviceability.combinations` | 1.0L + 1.0S; 1.0D + 1.0L + 1.0S | Project criteria (your decision 2026-11-23) |

## C. Claude's assumptions to confirm or change

| ID | Assumption | Recorded |
| --- | --- | --- |
| C1 | Beams belong to the level whose floor they support; walls and posts to the level they stand on | DECISIONS 2026-11-25 |
| C2 | Header top = wall top − (plates − 1) × 38 mm | DECISIONS 2026-11-25 |
| C3 | Drawing defaults: 2x6 studs at 406 mm, 140 mm walls, 3 plates, 2032 mm openings | DECISIONS 2026-11-25 |
| C4 | Section changes reset the model gate; labels, notes and verified status do not | DECISIONS 2026-11-25 |
| C5 | Default wall height 2.47 m (placeholder; you are deciding between 2.47 m and a 9 ft ceiling) | DECISIONS 2026-11-25 |
| C6 | Fewer than 4 joists on a beam triggers the discrete-joist warning | DECISIONS 2026-11-29 |
| C7 | Posts present their thinner side along the beam for bearing | DECISIONS 2026-11-29 |
| C8 | A beam rests on another beam only where its end lands on it (hanger) | DECISIONS 2026-11-29 |
| C9 | Unset beam bracing = assumed braced, listed as an open item per beam | DECISIONS 2026-11-29 |
| C10 | Member strength checks use downward loads; uplift drives anchorage only ("stress reversal not checked" flag) | DECISIONS 2026-11-29 |
| C11 | Overhang pieces keep their upward share apart in distribution; interior spans net | DECISIONS 2026-11-29 |
| C12 | Joists placed from the surface edge at the spacing (first offset 0) for line loads across joists | DECISIONS 2026-11-29 |
| C13 | Show FAIL first when also blocked. House-wide errors or missing loads block approval of screened members, and assumptions elsewhere prevent PASS. | M5.1 |
| C14 | Allow a blocked section only as assumed geometry. Disable failed choices in Design. Reconfirm after edits. | M5.3 |
| C15 | Clear acknowledgements on any edit, confirmation change or reload. | M5.4 |
| C16 | Gable practice inputs listed in DECISIONS, including bracing, plate species, roof ties and M4-B test loads. For demonstration only. | Gable demo |

## D. Hand checks to run when you test

| ID | What | Where |
| --- | --- | --- |
| D1 | 4.2 m beam worked example | `docs/WORKED_EXAMPLE_M1.md` |
| D3 | M4-B two-storey path, both tracks | `docs/ACCEPTANCE_TESTS.md`, Milestone 4 |
| D4 | M4-C anchorage 1.901 kN | same |
| D5 | Example house in Analyze: spot-check B1, P1 and FT1 | the app |

## E. Not checked yet (shown as open items in the app)

- Wind (uplift and lateral) — Milestone 8.
- Roof thrust — later.
- Drift, sliding and unbalanced snow — later.
- Larger-roof Cb formula — needs A3 and the formula.
- Stud wall checks, footing design — later.
- Stress reversal in members that receive uplift — later.
- Foundation wall and footing self-weight in footing reactions.
