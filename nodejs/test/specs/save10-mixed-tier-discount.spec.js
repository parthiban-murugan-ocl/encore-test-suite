// SAVE10 — 10% off Standard-tier seats only (PRD footnote 1).
//
// Why a MIXED-TIER booking is the test that actually exercises the rule:
// a Standard-only basket cannot distinguish "10% off Standard" from "10% off
// everything" — both produce the same total. Putting VIP seats in the same
// basket separates them. For Neon Skyline (Standard $65, VIP $120):
//
//   2 Standard + 1 VIP  ->  subtotal $250.00
//     rule honoured : discount 10% of $130 (Standard only) = $13.00 -> total $237.00
//     rule ignored  : discount 10% of $250 (whole basket)  = $25.00 -> total $225.00
//
// The spec reads tiers and prices off the seat labels rather than hardcoding
// them, so the arithmetic survives catalog changes, and asserts against both
// the correct total and the total a tier-blind implementation would produce.

const assert = require("assert");

const EVENT_RESOURCE_ID = "event-card-evt-01"; // "Neon Skyline" — has both VIP and Standard rows
const DISCOUNT_CODE = "SAVE10";
const STANDARD_SEATS_WANTED = 2;
const VIP_SEATS_WANTED = 1;

const byResourceId = (id) => `android=new UiSelector().resourceId("${id}")`;

// "Seat C1, standard, available, $65"
const SEAT_LABEL = /^Seat (\S+),\s*(\w+),\s*(\w+),\s*\$([\d.]+)$/;

// Work in integer cents — floating-point dollars round badly at the 2nd decimal.
const toCents = (text) => Math.round(parseFloat(String(text).replace(/[^0-9.]/g, "")) * 100);
const fmt = (cents) => `$${(cents / 100).toFixed(2)}`;

async function tap(resourceId, timeout = 20000) {
  const element = await $(byResourceId(resourceId));
  await element.waitForDisplayed({ timeout });
  await element.click();
  return element;
}

async function readSeatMap() {
  const elements = await $$('android=new UiSelector().resourceIdMatches("seat-[A-Z][0-9]+")');
  const seats = [];
  for (const element of elements) {
    const label = await element.getAttribute("content-desc");
    const match = SEAT_LABEL.exec((label || "").trim());
    if (!match) continue;
    seats.push({
      id: match[1],
      tier: match[2].toLowerCase(),
      state: match[3].toLowerCase(),
      priceCents: toCents(match[4]),
    });
  }
  return seats;
}

describe("SAVE10 discount (DC-023)", () => {
  it("discounts Standard seats only and leaves VIP seats at full price", async () => {
    await tap("continue-as-guest-button");

    const eventList = await $(byResourceId("event-list-screen"));
    await eventList.waitForExist({ timeout: 20000 });
    const eventCard = await $(
      `android=new UiScrollable(new UiSelector().resourceId("event-list").scrollable(true))` +
        `.scrollIntoView(new UiSelector().resourceId("${EVENT_RESOURCE_ID}"))`
    );
    await eventCard.waitForExist({ timeout: 20000 });
    await eventCard.click();

    await tap("select-seat-button");
    await $(byResourceId("seat-selection-screen")).then((e) => e.waitForDisplayed({ timeout: 20000 }));

    // Build the mixed-tier basket from whatever the venue actually offers.
    const seats = await readSeatMap();
    const available = (tier) => seats.filter((s) => s.tier === tier && s.state === "available");
    const standard = available("standard").slice(0, STANDARD_SEATS_WANTED);
    const vip = available("vip").slice(0, VIP_SEATS_WANTED);

    assert.strictEqual(
      standard.length,
      STANDARD_SEATS_WANTED,
      `need ${STANDARD_SEATS_WANTED} available Standard seats, found ${standard.length}`
    );
    assert.strictEqual(
      vip.length,
      VIP_SEATS_WANTED,
      `need ${VIP_SEATS_WANTED} available VIP seat(s), found ${vip.length}`
    );

    const chosen = [...standard, ...vip];
    console.log(
      `Basket: ${chosen.map((s) => `${s.id}(${s.tier} ${fmt(s.priceCents)})`).join(", ")}`
    );
    for (const seat of chosen) {
      await tap(`seat-${seat.id}`);
    }

    await tap("seat-selection-continue-button");

    // Apply the code.
    const input = await $(byResourceId("discount-input"));
    await input.waitForDisplayed({ timeout: 20000 });
    await input.click();
    await input.setValue(DISCOUNT_CODE);
    await tap("discount-apply-button");
    await browser.pause(1500);

    await tap("discount-continue-button");
    await $(byResourceId("payment-screen")).then((e) => e.waitForDisplayed({ timeout: 20000 }));

    // What the rule says the numbers must be.
    const standardCents = standard.reduce((sum, s) => sum + s.priceCents, 0);
    const vipCents = vip.reduce((sum, s) => sum + s.priceCents, 0);
    const subtotalCents = standardCents + vipCents;
    const expectedDiscountCents = Math.round(standardCents * 0.1); // Standard only
    const expectedTotalCents = subtotalCents - expectedDiscountCents;
    const tierBlindTotalCents = subtotalCents - Math.round(subtotalCents * 0.1);

    const actualSubtotalCents = toCents(await $(byResourceId("payment-subtotal")).then((e) => e.getText()));
    const actualTotalCents = toCents(await $(byResourceId("payment-total")).then((e) => e.getText()));

    console.log(
      `subtotal=${fmt(actualSubtotalCents)} total=${fmt(actualTotalCents)} ` +
        `expected=${fmt(expectedTotalCents)} tier-blind-would-be=${fmt(tierBlindTotalCents)}`
    );

    assert.strictEqual(
      actualSubtotalCents,
      subtotalCents,
      `subtotal should be the sum of undiscounted seat prices (${fmt(subtotalCents)}), got ${fmt(actualSubtotalCents)}`
    );

    // Read the per-seat lines before asserting, so a failure can report the
    // whole picture rather than whichever line happened to be checked first.
    const vipLines = [];
    for (const seat of vip) {
      const line = await $(byResourceId(`payment-line-price-${seat.id}`));
      if (await line.isExisting()) {
        vipLines.push({ seat, actualCents: toCents(await line.getText()) });
      }
    }
    for (const { seat, actualCents } of vipLines) {
      console.log(`VIP line ${seat.id}: billed ${fmt(actualCents)}, base ${fmt(seat.priceCents)}`);
    }

    // The assertion the whole booking exists for.
    assert.strictEqual(
      actualTotalCents,
      expectedTotalCents,
      `total should be ${fmt(expectedTotalCents)} — 10% off the ${fmt(standardCents)} Standard portion only, ` +
        `VIP ${fmt(vipCents)} undiscounted — but got ${fmt(actualTotalCents)}` +
        (actualTotalCents === tierBlindTotalCents
          ? `, which is 10% off the entire ${fmt(subtotalCents)} basket: SAVE10 discounted the VIP seats, and PRD footnote 1 says it must not`
          : "")
    );

    // The discount line, when the app renders one, must be 10% of the Standard
    // seats only — not 10% of the basket.
    const discountLine = await $(byResourceId("payment-discount"));
    if (await discountLine.isExisting()) {
      const actualDiscountCents = toCents(await discountLine.getText());
      assert.strictEqual(
        actualDiscountCents,
        expectedDiscountCents,
        `SAVE10 discount should be 10% of the Standard subtotal (${fmt(expectedDiscountCents)}), got ${fmt(actualDiscountCents)}`
      );
    }

    // VIP seats must still be billed at full price on their own line.
    for (const { seat, actualCents } of vipLines) {
      assert.strictEqual(
        actualCents,
        seat.priceCents,
        `VIP seat ${seat.id} should stay at full price ${fmt(seat.priceCents)}, got ${fmt(actualCents)}`
      );
    }
  });
});
