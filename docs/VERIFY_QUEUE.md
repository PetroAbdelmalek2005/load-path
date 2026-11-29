# Verify queue: what Baher must check

Baher asked Claude to code Milestone 4 without stopping, and to list everything that needs his check (2026-11-29).
This file is that list. Work top to bottom. Tick an item when it is done, or tell Claude the answer.

Every number in the app still shows UNVERIFIED until the code values below are verified.

## 1. Engineering choices Claude made during M4 (decide: keep or change)

| # | Choice | Why | Where to see it |
| --- | --- | --- | --- |
| [ ] 1 | **Bearing is measured from the beam end as drawn.** A beam drawn to a post or wall centreline gets half the bearing and a "partial bearing" warning (M4-B posts: 57 of 114 mm; example house B1 on the foundation walls: 100 of 200 mm). | The approved plan (item 8, M4-N). | Analyze → B1 → Bearing lengths. **Decide:** keep, or treat "drawn to centre" as full bearing. |
| [ ] 2 | **Post orientation is unknown.** The smaller post side is taken along the beam for bearing. | Conservative: shorter bearing. | Member detail → Bearing lengths. |
| [ ] 3 | **Design span runs between bearing centres.** Load over an end bearing goes straight into that support. | The reaction acts at the bearing centre (approved plan); without this, every bearing became a tiny false cantilever with false uplift. | `beamModel()` in `src/model/loadPath.ts`. |
| [ ] 4 | **When two supports overlap** (a linked post on top of a wall), the explicit one takes the load: linked post, then post, wall, beam. A warning names both. | Matches what the engineer drew and linked. Test M's side walls lie under the beam ends next to the posts. | Analyze → Open items → Warnings. |
| [ ] 5 | **No elevation check on beam-on-wall supports.** A dropped beam is assumed to bear on the wall below it. | Plan geometry only, as approved. | — |
| [ ] 6 | **Beams: compression edge assumed braced** (KL = 1.0) by the framing they carry. Each beam lists this as an open item. There is no on-screen switch yet. | Bending is refused when not braced; refusing every beam would block all results. | Open items. **Decide:** keep the default, or make it a required input. |
| [ ] 7 | **Wall self-weight** = wall dead load × height, along the wall **except over openings**. Non-bearing walls get **no** self-weight (assumed covered by the floor dead load). | Headers carry their own self-weight. | **Confirm** both. |
| [ ] 8 | **A bearing wall on joists only** (no wall or beam under it) is a "no support below" error. Transfer through joists is not built. | Never guess a load path. | — |
| [ ] 9 | **M4-D read as live load on both spans.** Then both end posts get 8.75 kN down and 1.25 kN uplift (from the far span); the middle post 25 kN. | The plan's middle-post value (10wL/8 = 25 kN) needs both spans loaded. | `tests/model/m4.test.ts`. |
| [ ] 10 | **Envelope framing, dead load:** one framing per member, the one with the larger net downward dead load. Live and snow: downward and uplift each from the worse framing. | Dead load is never patterned; mixing would cut gravity dead load. **Limit:** anchorage does not also check the other framing's dead load. | DECISIONS.md. |
| [ ] 11 | **Envelope reactions:** each incoming live/snow item and each span is on or off on its own. | Gives at least the true pattern maximum; equals it when no span mixes signs. | — |
| [ ] 12 | **Reverse loading run:** a beam with live/snow uplift items is also checked with only those items on (plus dead). The worse ratio of each check is shown. | Catches reverse bending from uplift. | Member detail: "(reverse loading)". |
| [ ] 13 | **Dead load causing uplift takes the largest dead factor of the same case** (1.25 with 0.9D + 1.5L + 1.0S), read from the combinations. | Your rule; no new code value needed. | Anchorage tab → formula. |
| [ ] 14 | **Joists to the first member also get an anchorage check** (e.g. Test M overhang: joists of F1 to B1, 3.80 kN). Joists themselves are M5. | Beyond the plan's list; the same uplift crosses that connection. | Anchorage tab. |
| [ ] 15 | **Drift open item rule:** any roof or deck lower than any other roof in the model. | No code rule given yet; errs on listing too many. | Open items. |
| [ ] 16 | **Footings:** a pad under every post on the lowest level; a strip under every bearing wall on the lowest level and every foundation wall. | Plan: report only. | Footing reactions tab. |
| [ ] 17 | **Part 9 snow:** surface snow from a roof set to Part 9 gets no Is. Snow loads typed directly on a member still get Is. | Your Q5 answer covers roofs; members have no rule set. | — |
| [ ] 18 | **Strip footing anchorage** sums each wall piece (kN), not per metre. | Simpler; uplift on walls is rare without wind. | — |
| [ ] 19 | **Header jack studs:** no stud-pack item in the header's own wall; yes in walls below. | Jack studs are the stud pack. | Open items. |
| [ ] 20 | **Plate bearing** uses the beam's bearing area (beam width × bearing length), the plate species' fcp and the beam reaction's KD. | Approved plan item 8. | Member detail → Plate bearing. |

## 2. Code values still to verify

Run `npm run verify-list` and open `docs/CODE_VALUES_TO_VERIFY.md` (27 of 47 unverified). The ones that matter most for M4:

- [ ] **Table 4.1.3.2.-A footnotes.** Is the companion live load in case 3 reduced to 0.5L for dwellings? M4-I's governing case flips if it is (26.95 vs 26.76 kN/m, 0.7 % apart).
- [ ] **`loads.liveResidential` (1.9 kPa)**: still unverified. It is on every floor.
- [ ] **`sawnLumber.part9MinBearing` { beams, joists }**: blank. Beams 9.23.8.1 (to confirm); joists clause to confirm.
- [ ] **The 25 O86 and density values** (φ factors, strengths, KD rule, KZ, KH, KS, KT, KB, KZcp, column factors, built-up factor 0.6, deflection limits, wood density).
- [ ] **`snow.characteristicLengthRule`**: blank, so the large-roof check never runs.

## 3. Still open from earlier milestones

- [ ] Default wall height 2.47 m (or a 9 ft ceiling).
- [ ] Minimum joist count warning threshold (4).
- [ ] Milestone 2 modelling choices in DECISIONS.md (2026-11-25).
- [ ] Reading of "entire roof width" for the Part 9 Cb: the plan extent across the ridge of the **whole connected roof** (roof surfaces on the same level that touch, within 10 mm). Cb 0.45 shows "confirm roof width". Built in M4.
- [ ] Deck snow reading, with the SLS rule: a Part 4 deck where snow governs uses S·Is(SLS) for deflection (e.g. 6.0 kPa ULS, 5.4 kPa SLS); a Part 9 deck uses one value (no Is). Built in M4.

## 4. Not built (shown as open items, not hidden)

- Wind (all of it, including roof uplift). Lateral loads. Thrust on pitched roofs.
- Stud wall checks. Joist and rafter checks (M5). Footing design (reported only).
- Post bearing on the beam above and the base below (end grain, post caps).
- Foundation wall and footing self-weight.
- Drift and sliding snow.

## 5. How to test M4 yourself

1. In a terminal, in the project folder: `npm install`, then `npm run dev`. Open the address it prints.
2. Model → "load an example house" → "Confirm model" → "Yes".
3. Open Analyze. It says the wall dead load is blank. Loads → Project loads: enter floor dead 0.5 and wall dead 0.5 (TEST DATA). Back to Analyze.
4. Check: the green Test N line; B1 at the top of the member table; click B1 for its checks and every combination; choose "F1 dead" in "Show the path of a load" and see F1 dead → B1 → P1 → FT1.
5. Compare against the hand values in `docs/ACCEPTANCE_TESTS.md` (Milestone 4). The automated tests already check them: `npm test`.
