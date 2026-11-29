# Acceptance Tests

Port every test below into Vitest. Tolerance 0.5% unless stated. Tests A to E were checked by hand by Baher's assistant against the prototype in `reference/engine.js`. Tests F to M are standard closed-form results. F and G were also checked by numerical integration.

Shared section for A, B and D: 3-ply 2x10, each ply 38 × 235 mm (b = 114, d = 235). SPF No.1/No.2 with fb 11.8, fv 1.5, fcp 5.3, E 9500, E05 6500 MPa. KZb = KZv = 1.1, KH = 1.0, KS = KT = 1.0, compression edge braced (KL = 1.0). Self-weight at 5.0 kN/m³ = 0.134 kN/m. S = 1,049,275 mm³, I = 123.29 × 10⁶ mm⁴.

## Member design (wood checks)

**Test A.** Simple span 4.0 m. Dead 0.6 kPa × 4.0 m, live 1.9 kPa × 4.0 m.
- 1.25D + 1.5L: wf = 14.567 kN/m, Mf = 29.135 kN·m, Vf = 29.135 kN
- Mr = 12.258 kN·m (KD = 1.0), Vr = 26.522 kN
- 1.4D: Mf = 7.095 kN·m, KD = 0.65, Mr = 7.967 kN·m
- Live load deflection = 21.63 mm

**Test B.** Simple span 3.6 m. Dead 0.6 kPa × 2.5 m, live 1.9 kPa × 2.5 m, dead line load 1.0 kN/m full length, dead point load 5.0 kN at 1.8 m.
- 1.25D + 1.5L: Mf = 22.50 kN·m, Vf = 21.88 kN
- Total specified deflection (D + L) = 17.9 mm
- Specified dead reaction at each end = 7.24 kN

**Test C.** Simple span 4.0 m, point load 10 kN at midspan only. M = 10.0 kN·m. Deflection = PL³/48EI.

**Test D.** Span 4.0 m. Dead 3.0 kPa × 2.0 m (6.0 kN/m) plus self-weight 0.134 kN/m. Live 1.9 kPa × 1.0 m (1.9 kN/m). For 1.25D + 1.5L: KD = 1 − 0.5 log10(6.134 / 1.9) = 0.7455.

**Test E.** Post: 3-ply 2x6 (114 × 140 mm) SPF No.1/No.2, Le = 2.4 m, Fc = 11.5 MPa. Thin axis (d = 114 mm): Cc = 21.05, KZc = 1.237, KC = 0.6315, Pr = 114.7 kN for a solid section, before any built-up reduction. Wide axis (d = 140 mm): Cc = 17.14, Pr = 135.4 kN.

## Load shapes on a simple span

**Test F. Partial uniform load.** L = 6.0 m, w = 5.0 kN/m from x = 0 to x = 3.0 m.
- R1 = 11.25 kN, R2 = 3.75 kN
- Mmax = 12.656 kN·m at x = 2.25 m

**Test G. Triangular load.** L = 6.0 m, w = 0 at x = 0 rising to 6.0 kN/m at x = 6.0 m.
- Total = 18.0 kN, R1 = 6.0 kN, R2 = 12.0 kN
- Mmax = wL²/(9√3) = 13.856 kN·m at x = L/√3 = 3.464 m
- Δmax = 0.00652 wL⁴/EI (w = peak intensity), equal to 0.01304 WL³/EI (W = total load), at x = 0.5193L

**Test H. Trapezoidal load.** Any trapezoid must equal the sum of a uniform load plus a triangular load. Test L = 5.0 m, w1 = 2.0 at x = 0, w2 = 6.0 at x = 5.0: reactions equal (uniform 2.0) + (triangle 0 to 4.0). R1 = 5.0 + 3.333 = 8.333 kN, R2 = 5.0 + 6.667 = 11.667 kN.

**Test I. Point moment.** L = 5.0 m, M0 = 10.0 kN·m at x = 2.0 m. Reactions are 2.0 kN each, equal and opposite. The moment diagram jumps by 10.0 kN·m at x = 2.0 m, with magnitudes 4.0 just left and 6.0 just right.

## Support conditions

**Test J. Cantilever.** L = 2.0 m, uniform w = 3.0 kN/m. Fixed-end moment 6.0 kN·m, shear 6.0 kN, tip deflection wL⁴/8EI.

**Test K. Two equal continuous spans, both loaded.** Each span L, uniform w. Reactions 3wL/8, 10wL/8, 3wL/8. Moment at the middle support = −wL²/8.

**Test L. Two equal continuous spans, one span loaded (pattern load).** Uniform w on span 1 only. R_A = 7wL/16, R_B = 10wL/16, R_C = −wL/16 (uplift). Middle support moment = −wL²/16. Maximum positive moment = 49wL²/512 = 0.0957wL² at 7L/16 from A. The pattern-load engine must find this case and report it as governing for positive moment.

## Load path

**Test M. Floor to foundation.** Self-weight off for this test.
- Floor surface 4.0 m × 3.6 m. Joists span 2.0 m each way from two exterior bearing walls to a central beam 3.6 m long.
- Beam on two posts, one at each end. Posts bear on footings.
- Dead 0.5 kPa, live 1.9 kPa on the whole surface.
- Beam line load: dead 1.0 kN/m, live 3.8 kN/m (tributary 2.0 m).
- Each post: dead 1.8 kN, live 6.84 kN.
- Each exterior wall: dead 1.8 kN, live 6.84 kN in total (0.5 and 1.9 kN/m over 3.6 m).
- Sum of all foundation reactions = 7.2 kN dead and 27.36 kN live, equal to the applied load.

**Test N. Equilibrium on every model.** For any model, the sum of applied loads per pattern must equal the sum of foundation reactions per pattern, within 0.01%. Run this check automatically after every analysis and show a warning if it fails.

## Milestone 2: model and 3D

Approved by Baher 2026-11-25.

**M2-A. Closed rectangle by typed lengths.** Draw four walls by typed lengths, 8.0 m × 6.0 m. They form a closed rectangle within 1 mm. Second run: type 26'-3" × 19'-8 1/4". It also closes within 1 mm.

**M2-B. Undo and redo.** Make 20 edits, including a delete, a level copy and an opening. Undo all, then redo all. The model is deep-equal to the state at each end.

**M2-C. Save round trip.** Save to JSON and reopen. The model is deep-equal, IDs included.

**M2-D. Copy level.** Copy Level 1 up. The new level sits at the correct elevation. Every element is copied with a new ID.

**M2-E. Model gate.** Confirm the model, then move one wall. The model is unconfirmed. Undo the move. The model stays unconfirmed.

**M2-F. Member panel.** Click a beam in 3D. The panel shows its section, length, level and status.

**M2-G. Snapping.** A beam end within the snap distance of a post snaps exactly onto the post.

**M2-H. Open items.** The open-items list shows every assumed element.

**M2-I. File version.** Opening a file with an unknown or older version shows a clear message. The app does not corrupt the file.

**M2-J. Opening header.** Adding an opening creates a header marked assumed, with the default section.

**M2-K. Post length.** Moving the beam above a post updates the post's length automatically.

**M2-L. Bare numbers.** A bare number uses the project's bare-number unit. The converted value appears before it is accepted.

## Milestone 3: loads

Approved by Baher 2026-11-29. Values marked TEST DATA are not real code values.

**M3-A. Test M floor.** 4.0 × 3.6 m, joists spanning 2.0 m each way to a centre beam. D 0.5 kPa, L 1.9 kPa. Beam: D 1.0 kN/m, L 3.8 kN/m. End walls: D 0.5 kN/m, L 1.9 kN/m. The two walls parallel to the joists get 0 kN/m from the area load. Total D on members = 7.2 kN.

**M3-B. Patch load.** 2 × 2 m patch at x 0.5–2.5 m, y 1.0–3.0 m, 1.0 kPa (4.0 kN) on the Test M floor. Each member's partial line load from y 1.0 to 3.0 m: wall A 0.5625 kN/m, beam 1.375 kN/m, wall C 0.0625 kN/m.

**M3-C. Varying load.** q from 1.0 kPa at x = 0 to 3.0 kPa at x = 4 m on the Test M floor. Total 28.8 kN, resultant at x = 2.333 m. Wall A 1.333, beam 4.0, wall C 2.667 kN/m.

**M3-D. Point load on a surface.** P = 10 kN at 0.3 m from member A, members 1.2 m apart: A = 7.5 kN, B = 2.5 kN. Directly on member A: A = 10 kN, B = 0.

**M3-E. Slope conversion.** 1.0 kPa on the slope at 6/12 = 1.118 kPa on horizontal projection.

**M3-F. Snow (TEST DATA).** Ss 2.0, Sr 0.4, Cb 0.8, Cw = Ca = 1.0, slope 45°. Non-slippery (30° to 70°): Cs 0.625, S 1.4 kPa. Slippery (TEST DATA 15° to 60°): Cs 1/3, S 0.9333 kPa. A blank input blocks the result.

**M3-G. Totals and moment.** For every distributed load and type, the total and the resultant moment about one point match the applied load within 0.01 %. Runs automatically.

**M3-H. Templates.** A template stores its inputs as its source and creates no load without the engineer's weights.

**M3-I. Load highlight.** Clicking a load in 3D highlights every member it reaches.

**M3-J. Non-bearing wall.** A non-bearing wall under a surface gets no load and triggers the warning.

**M3-K. Self-weight once.** No member gets self-weight twice; joists and rafters get none.

**M3-L. Joist continuity.** The Test M floor set to continuous gives beam D 1.25 kN/m and walls D 0.375 kN/m (two equal spans: 10/8 and 3/8 of wL). Set to simple, the surface shows the interior-support note.

**Extra M3 checks (Baher review, 2026-11-29).** Uplift from a loaded overhang is its own item, flagged on the member, never netted. Headers and posts get self-weight once. A load entered as 2250 lb at 1'-0" gives 10.0085 kN split 7.466 / 2.542 kN on members 1.2 m apart; 40 psf gives 1.9152 kPa; 150 plf gives 2.1891 kN/m.

**Review items 7 to 9 (Baher, 2026-11-29).** A patch 0–2 m × 0–3.6 m on the Test M floor gets no "outside" warning. Test M with a 0.6 m overhang and a 1.0 kPa patch on the overhang only gives beam −0.09 kN/m (uplift, flagged on the load and the member) and wall C 0.69 kN/m. Joist-point line loads are checked against the line as drawn, with a moment allowance of F × s/2.

**Continuity note (Baher, 2026-11-29).** Spans 2.0 + 3.0 m, 1 kPa, simple joists: the note says the interior support would carry 29.2% more if continuous (3.23 vs 2.50 kN/m). Test M (equal spans): 25.0% (2.50 vs 2.00 kN/m per 1 kPa).

## Milestone 4: load path

Approved by Baher 2026-11-29 (with the M4-C correction). All loads TEST DATA. Tests read the TEST DATA fixture `tests/fixtures/code-values.test-data.json`, never `src/data/code-values.json`. Automated in `tests/model/m4.test.ts` and `tests/e2e/analyze.spec.ts`.

**M4-A. Test M.** Posts under the beam ends. Each post D 1.8 / L 6.84 kN. Walls A and C each D 1.8 / L 6.84 kN in total. Foundation sum D 7.2 / L 27.36 kN. Self-weight off.

**M4-B. Two-storey path.** Ground slab at 0; foundation walls at x = 0 and 6.0 m on SF1, SF2; posts P1, P2 (3-ply 2x6) at (3.0, 0) and (3.0, 4.0) on FT1, FT2. Upper (+2.770 m, floor depth 0.300 m, wall height 2.470 m): beam B (3-ply 2x10, dropped, self-weight off) at x = 3.0 m; stud walls at x = 0, 3.0, 6.0 m; W at 3.0 bearing on B. Flat roof and floor span 3.0 m each way. Roof D 1.0, S 2.0 kPa; floor D 0.5, L 1.9 kPa; stud wall 0.5 kPa × 2.47 m = 1.235 kN/m. Envelope framing (default).
- Roof → W 3.75 D, 7.5 S kN/m (continuous governs: the two-span rafter test). Roof → exterior walls 1.5 D, 3.0 S (simple governs).
- Floor → B 1.875 D, 7.125 L; floor → foundation walls 0.75 D, 2.85 L kN/m.
- B: D 6.86, L 7.125, S 7.5 kN/m. B → each post D 13.72, L 14.25, S 15.0 kN. Post self-weight 0.178 kN (length 2.235 m).
- FT1, FT2: D 13.898, L 14.25, S 15.0 kN. SF1, SF2: D 13.94, L 11.4, S 12.0 kN.
- Chain at FT1 for the roof snow: R1 snow → W → B → P1 → FT1.

**M4-C. Uplift down the path.** Test M with the floor extended 1.0 m past wall C, simple framing, D 0.5 kPa everywhere, balcony L 4.8 kPa on the overhang only, self-weight off. Per metre of B1: +1.000 D (resists), −0.125 D (causes), −1.200 L (uplift item). Anchorage 0.9(1.000) − 1.25(0.125) − 1.5(1.200) = −1.056 kN/m; 1.901 kN uplift at each post. "Anchorage required" at B1–P1, B1–P2, P1–FT1, P2–FT2 (and at the joists of the floor to B1, flagged for M5). Wall C: D 1.125, L 6.0 kN/m. Wall A: D 0.5, L 0.

**M4-D. Pattern on a continuous beam.** Test L as a beam on three posts, live 5 kN/m on both 4 m spans. End posts 7wL/16 = 8.75 kN down plus wL/16 = 1.25 kN uplift as its own item; middle post 10wL/8 = 25 kN.

**M4-E, F, G.** No support below names the member and the end. A cycle lists the loop. A reaction on a non-bearing wall is an error. Also: zero-length post; blank wall dead load.

**M4-H. Whole-model equilibrium** on the equilibrium track (simple framing, all loaded), within 0.01 % per type: M4-B (applied D 51.177, L 45.6, S 48.0 kN), M4-A, and the example house.

**M4-I.** B in M4-B: bending governed by 1.25D + 1.5S + 1.0L (wf/KD 26.95 vs 26.76 kN/m for 1.25D + 1.5L + 1.0S).

**M4-J.** The Part 9 minimum (TEST DATA 1.0 kPa) raises 0.895 to 1.0 kPa, and is blocked while blank.

**M4-K.** Selecting the R1 snow load lights R1, all three Upper walls, B, P1, P2, both foundation walls and all four footings.

**M4-L.** An unconfirmed model shows "Analysis locked: confirm the model" and no results.

**M4-M.** A point load on a wall adds "Stud pack / post in wall required at x = …". Bearing runs on the beam (beam fcp) and the top plate (plate fcp); a blank plate species blocks the plate check.

**M4-N.** A beam ending halfway across a 140 mm wall gets 70 mm bearing and a partial-bearing warning.
