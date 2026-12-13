# Harvest feedback: manual acceptance checklist

Not yet performed against the live website or Africa's Talking simulator.
Automated browser journeys use an isolated in-memory database and synthetic users.

## Preparation

Use a dedicated synthetic farmer with a known private password and USSD PIN,
two seasonal plans on one fictional plot, an assigned approved test officer and
an unassigned test officer. Use a separately approved test environment/accounts.
Do not enter test harvests against existing real farmer records without approval.
Do not reset passwords, apply migrations again or rerun the populated one-time
MariaDB suite. Keep the verified backup and verification database intact.

For repeatable examples, use a synthetic plot registered as 1 acre and Long Rains
and Short Rains plans. Keep passwords, PINs and personal information out of reports.

## Farmer website

- [ ] Log in and open Planning History. Plot/year filters still work, and each
      unreported season says Harvest not recorded rather than zero yield.
- [ ] Long Rains: choose Record Harvest. Confirm registered acreage defaults to
      1 acre; the registered-area summary shows 1.000 acres. Enter 1000 kg and
      Save. Expect 1000 kg/acre and a recorded timestamp. Refresh to verify storage.
- [ ] Short Rains: enter 900 kg, correct cultivated acreage to 0.75 and Save.
      Expect 1200 kg/acre, displayed acreage 0.750 acres and registered plot still
      1.000 acres. Long Rains must remain unchanged.
- [ ] Correct Short Rains to 800 kg and 0.5 acres. Cancel the replacement
      confirmation first: both edited fields remain and nothing is saved.
      Confirm next: expect 1600 kg/acre, 0.500 acres and an updated timestamp.
- [ ] Correct the quantity to zero with acreage unchanged. Expect zero kg/acre,
      not missing harvest. Restore an agreed test value only in this test account.
- [ ] Reject zero/negative acreage, seven decimal places, negative kg and four
      quantity decimal places. Input stays available for correction.
- [ ] Open the same record in two tabs. Save an acreage correction in one, then
      submit a different correction from the other. Expect a conflict and no
      overwrite; reload before trying again.
- [ ] Enter 0.750001 acres. Confirm the exact six places survive saving/reopening
      while summaries show 0.750 acres and yield uses 0.750001, not 0.750.

## USSD through the official sandbox

Use the already approved secure callback runtime. Do not weaken callback
authentication, enable a public exception or change the dashboard for this test.
If that runtime is unavailable, record the journey as blocked rather than passed.

- [ ] Dial the configured sandbox code, choose 2.Record Harvest and enter the
      test farmer's PIN privately. Select View plots, the fictional plot and season.
- [ ] Confirm the default acreage using 1.Confirm, enter harvested kg and inspect
      the final acreage/quantity summary. Only 1.Save may persist the entry.
- [ ] Start another dial: choose 2.Correct acreage, enter 0.750001 acres and a
      three-place kg value. Confirm and save. Verify the same values on the website.
- [ ] Correct an existing record's acreage and quantity. Check previous values
      and the replacement warning. Test 0.Cancel before saving.
- [ ] Report zero kg: zero at the quantity prompt is data, not cancellation.
      Zero at the acreage entry prompt cancels; nonpositive acreage cannot be saved.
- [ ] Check saved-screen 0.Exit after decimal acreage and decimal kilograms.
      Check pagination where the test account has enough plots/seasons.
- [ ] Wrong PIN, invalid menu selection and expired session must not save data.
      A website correction after USSD confirmation must make that confirmation stale.
- [ ] If duplicate callback delivery is exercised using an approved test harness,
      verify one record only and no overwrite of a newer website correction.
- [ ] Record whether requests actually travelled through Africa's Talking; local
      callback tests alone do not establish sandbox acceptance.

## Officer and regression checks

- [ ] Assigned approved officer: Harvest Performance shows the synthetic farmer,
      plot, chronological seasons, kg, three-place acreage, timestamps and actual
      kg/acre. The line graph agrees with the table. Missing seasons remain gaps;
      reported zero remains zero. No harvest editing controls exist.
- [ ] Unassigned or unapproved officer: direct page/API requests cannot read the
      farmer's harvests. A farmer cannot read another farmer's harvest records.
- [ ] Verify registered acreage remains unchanged after all seasonal corrections,
      and one season's correction never changes the other season's snapshot.
- [ ] Generate the existing five fertilizer scenarios and review yield, costs,
      revenue, profit and ROI. Harvest corrections must not change plan inputs,
      saved fertilizer choice or those calculations.
- [ ] Check farmer/officer pages at desktop width and 320px, keyboard focus,
      validation messages, logout and expired-session login links.

Record pass/fail, environment, time and non-sensitive evidence for each step.
Keep synthetic records until cleanup is separately approved. Do not mark this
checklist complete based solely on automated fixture results.
