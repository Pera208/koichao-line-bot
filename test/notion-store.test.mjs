import test from "node:test";
import assert from "node:assert/strict";
import { createNotionStore } from "../src/notion-store.mjs";

const config = { notionToken: "fake-secret", inventoryDataSourceId: "inventory-id", bookingsDataSourceId: "bookings-id" };
const text = (value) => ({ rich_text: [{ plain_text: value }] });
const title = (value) => ({ title: [{ plain_text: value }] });
const select = (name) => ({ select: name ? { name } : null });
const number = (value) => ({ number: value });

function inventory(id = "cam-1") {
  return { id, properties: {
    Camera: title("Camera A"),
    "Price / Day": number(175),
    Status: select("Available"),
    Condition: select("Good"),
  } };
}

function booking(id = "booking-1") {
  return { id, properties: {
    Customer: title("Synthetic private customer"),
    "Customer Contact": text("Synthetic private contact"),
    Address: text("Synthetic private address"),
    Cameras: { relation: [{ id: "cam-1" }, { id: "cam-2" }] },
    "Rental Dates": { date: { start: "2027-01-02", end: "2027-01-04" } },
    Status: select("Pending"),
    "Pickup Method": select("EMS"),
    "Return Method": select("In person pickup"),
    "Booking Ref": text("TEST-0001"),
    "Quoted Amount": number(525),
    "Amount Paid": number(100),
    "Payment Status": select("Partial"),
    "Picked Up At": { date: { start: "2027-01-02T12:00:00.000+07:00" } },
    "Returned At": { date: null },
    "Total Revenue": { formula: { type: "string", string: "THB 525" } },
  } };
}

const createDraft = {
  ref: "TEST-0001",
  customer: "Synthetic private customer",
  cameraIds: ["cam-1", "cam-2"],
  startDate: "2027-01-02",
  endDate: "2027-01-04",
  pickupMethod: "EMS",
  returnMethod: "In person pickup",
  quotedAmount: 525,
  customerContact: "Synthetic private contact",
  address: "Synthetic private address",
  status: "Completed",
  amountPaid: 525,
};

function response(data) {
  return { ok: true, status: 200, json: async () => data };
}

function fixture(...responses) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url: new URL(url), ...options, body: options.body ? JSON.parse(options.body) : undefined });
    assert.ok(responses.length, "unexpected request");
    const item = responses.shift();
    if (item instanceof Error) throw item;
    return item;
  };
  return { store: createNotionStore(config, { fetchImpl }), requests };
}

test("queries every inventory page with filters and Notion headers", async () => {
  const { store, requests } = fixture(
    response({ results: [inventory()], has_more: true, next_cursor: "next" }),
    response({ results: [inventory("cam-2")], has_more: false, next_cursor: null }),
  );
  assert.deepEqual(await store.listInventory(), ["cam-1", "cam-2"].map(id => ({
    id, name: "Camera A", pricePerDay: 175, status: "Available", condition: "Good",
  })));
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.url.origin, "https://api.notion.com");
    assert.equal(request.url.pathname, "/v1/data_sources/inventory-id/query");
    assert.deepEqual(request.url.searchParams.getAll("filter_properties"), ["Camera", "Price / Day", "Status", "Condition", "Price 3+ Days", "Price 5+ Days", "Price 7+ Days", "Legacy", "Battery type", "Owner"]);
    assert.equal(request.method, "POST");
    assert.equal(request.headers["Notion-Version"], "2026-03-11");
    assert.equal(request.headers.Authorization, "Bearer fake-secret");
    assert.equal(request.redirect, "error");
    assert.ok(request.signal instanceof AbortSignal);
  }
  assert.deepEqual(requests[0].body, { page_size: 100 });
  assert.deepEqual(requests[1].body, { page_size: 100, start_cursor: "next" });
});

test("lists and gets authorized booking customer metadata", async () => {
  const { store, requests } = fixture(
    response({ results: [booking()], has_more: true, next_cursor: "a" }),
    response({ results: [booking("booking-2")], has_more: false }),
    response(booking()),
  );
  const expected = {
    id: "booking-1", ref: "TEST-0001", cameraIds: ["cam-1", "cam-2"],
    startDate: "2027-01-02", endDate: "2027-01-04", status: "Pending",
    pickupMethod: "EMS", returnMethod: "In person pickup", quotedAmount: 525,
    amountPaid: 100, paymentStatus: "Partial", pickedUpAt: "2027-01-02T12:00:00.000+07:00",
    returnedAt: null, totalRevenueEstimate: "THB 525", customer:"Synthetic private customer", customerContact:"Synthetic private contact", address:"Synthetic private address",
  };
  assert.deepEqual(await store.listBookings(), [expected, { ...expected, id: "booking-2" }]);
  assert.deepEqual(await store.getBooking("booking-1"), expected);
  for (const request of requests) {
    const filters = request.url.searchParams.getAll("filter_properties");
    assert.ok(filters.includes("Rental Dates"));
    assert.ok(filters.includes("Customer"));
    assert.ok(filters.includes("Customer Contact"));
    assert.ok(filters.includes("Address"));
  }
  assert.equal(requests[2].method, "GET");
  assert.equal(requests[2].url.pathname, "/v1/pages/booking-1");
});

test("normalizes historical blank values as null without inventing payment status", async () => {
  const { store } = fixture(response({ results: [
    { id: "historical", properties: {
      "Amount Paid": number(0), Cameras: { relation: [] }, "Booking Ref": { rich_text: [] },
      "Rental Dates": { date: null }, Status: { select: null }, "Pickup Method": { select: null },
      "Return Method": { select: null }, "Quoted Amount": number(null), "Payment Status": { select: null },
      "Picked Up At": { date: null }, "Returned At": { date: null }, "Total Revenue": { formula: null },
    } },
  ], has_more: false }), response({ results: [{ id: "inventory", properties: {
    Camera: { title: [] }, "Price / Day": number(null), Status: { select: null }, Condition: { select: null },
  } }], has_more: false }));
  assert.deepEqual(await store.listBookings(), [{
    id: "historical", ref: null, cameraIds: [], startDate: null, endDate: null,
    status: null, pickupMethod: null, returnMethod: null, quotedAmount: null, amountPaid: 0,
    paymentStatus: null, pickedUpAt: null, returnedAt: null, totalRevenueEstimate: null,
  }]);
  assert.deepEqual(await store.listInventory(), [{
    id: "inventory", name: null, pricePerDay: null, status: null, condition: null,
  }]);
});

test("create uses official data source parent and explicit Pending and unknown payment status", async () => {
  const { store, requests } = fixture(response(booking()));
  const result = await store.createBooking(createDraft);
  assert.equal(result.id, "booking-1");
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].url.pathname, "/v1/pages");
  const body = requests[0].body;
  assert.deepEqual(body.parent, { type: "data_source_id", data_source_id: "bookings-id" });
  assert.deepEqual(body.icon, { type: "external", external: { url: "https://www.notion.so/icons/user_gray.svg" } });
  assert.deepEqual(body.properties, {
    "Booking Ref": { rich_text: [{ type: "text", text: { content: "TEST-0001" } }] },
    Customer: { title: [{ type: "text", text: { content: "Synthetic private customer" } }] },
    Cameras: { relation: [{ id: "cam-1" }, { id: "cam-2" }] },
    "Rental Dates": { date: { start: "2027-01-02", end: "2027-01-04" } },
    "Pickup Method": { select: { name: "EMS" } },
    "Return Method": { select: { name: "In person pickup" } },
    "Quoted Amount": { number: 525 },
    Status: { select: { name: "Pending" } },
    "Payment Status": { select: null },
    "Customer Contact": { rich_text: [{ type: "text", text: { content: "Synthetic private contact" } }] },
    Address: { rich_text: [{ type: "text", text: { content: "Synthetic private address" } }] },
  });
  assert.ok(!JSON.stringify(body).includes("fake-secret"));
  assert.equal(result.customer,"Synthetic private customer");
});

test("update maps explicit fields and range plus null clearing only", async () => {
  const { store, requests } = fixture(response(booking()));
  const patch = {
    cameraIds: ["cam-2"], startDate: "2027-01-05", endDate: "2027-01-07",
    pickupMethod: "LM / Grab / Flash", returnMethod: "EMS",
    quotedAmount: 0, amountPaid: 100, paymentStatus: "Partial",
    pickedUpAt: "2027-01-05T12:00:00+07:00", returnedAt: null, status: "Renting",
  };
  await store.updateBooking("booking-1", patch);
  assert.equal(requests[0].method, "PATCH");
  assert.equal(requests[0].url.pathname, "/v1/pages/booking-1");
  assert.deepEqual(requests[0].body, { properties: {
    Cameras: { relation: [{ id: "cam-2" }] },
    "Rental Dates": { date: { start: "2027-01-05", end: "2027-01-07" } },
    "Pickup Method": { select: { name: "LM / Grab / Flash" } },
    "Return Method": { select: { name: "EMS" } },
    "Quoted Amount": { number: 0 },
    "Amount Paid": { number: 100 },
    "Payment Status": { select: { name: "Partial" } },
    "Picked Up At": { date: { start: "2027-01-05T12:00:00+07:00" } },
    "Returned At": { date: null },
    Status: { select: { name: "Renting" } },
  } });
});

test("invalid patches and drafts fail closed without network", async () => {
  const { store, requests } = fixture();
  for (const patch of [
    {}, { startDate: "2027-01-01" }, { endDate: "2027-01-05" },
    { startDate: "2027-02-30", endDate: "2027-03-03" },
    { startDate: "2027-01-07", endDate: "2027-01-05" },
    { customer: "" }, { ref: "No" }, { Address: "No" }, { status: "Booked" },
    { quotedAmount: -1 }, { amountPaid: Infinity }, { cameraIds: ["a", "a"] },
  ]) {
    await assert.rejects(store.updateBooking("booking-1", patch), { status: 400 });
  }
  await assert.rejects(store.createBooking({ ...createDraft, pickupMethod: "bad" }), { status: 400 });
  assert.equal(requests.length, 0);
});

test("sanitizes HTTP, network and malformed errors, never retries writes", async () => {
  let bodyRead = false;
  const { store, requests } = fixture({
    ok: false, status: 429, json: async () => { bodyRead = true; return { message: "fake-secret" }; },
  }, new Error("fake-secret"), response({ bogus: "fake-secret" }), {
    ok: true, json: async () => { throw Error("fake-secret"); },
  });
  for (const [operation, status] of [
    [() => store.createBooking(createDraft), 429],
    [() => store.updateBooking("booking-1", { status: "Pending" }), 502],
    [() => store.listBookings(), 502],
    [() => store.getBooking("booking-1"), 502],
  ]) {
    await assert.rejects(operation, error => error.status === status && !String(error).includes("fake-secret") && !error.cause);
  }
  assert.equal(bodyRead, false);
  assert.equal(requests.length, 4);
});

test("rejects truncated camera relations and cyclic pagination", async () => {
  const tooMany = booking();
  tooMany.properties.Cameras.has_more = true;
  const { store } = fixture(response(tooMany), response({ results: [], has_more: true, next_cursor: "a" }),
    response({ results: [], has_more: true, next_cursor: "a" }));
  await assert.rejects(store.getBooking("booking-1"), { status: 502 });
  await assert.rejects(store.listBookings(), { status: 502 });
});

test("normalizes a point date as a same-day rental", async () => {
  const singleDay = booking();
  singleDay.properties["Rental Dates"].date = { start: "2027-01-02", end: null };
  const { store } = fixture(response(singleDay));
  const result = await store.getBooking("booking-1");
  assert.equal(result.startDate, "2027-01-02");
  assert.equal(result.endDate, "2027-01-02");
});

test("rejects absent properties, malformed relations and request truncation", async () => {
  const badInventory = inventory();
  delete badInventory.properties.Status;
  const badBooking = booking();
  delete badBooking.properties["Rental Dates"];
  const badRelation = booking();
  badRelation.properties.Cameras = {};
  const { store } = fixture(
    response({ results: [badInventory], has_more: false }),
    response(badBooking), response(badRelation),
    response({ results: [booking()], has_more: false, request_status: { type: "incomplete", incomplete_reason: "query_result_limit_reached" } }),
    response({ results: [booking()], has_more: false, request_status: { type: "complete" } }),
  );
  await assert.rejects(store.listInventory(), { status: 502 });
  await assert.rejects(store.getBooking("booking-1"), { status: 502 });
  await assert.rejects(store.getBooking("booking-1"), { status: 502 });
  await assert.rejects(store.listBookings(), { status: 502 });
  assert.equal((await store.listBookings()).length, 1);
});

test('scheduled pickup/return and return location written separately and authorized staff may see normalized location',async()=>{
 const page=booking();page.properties['Scheduled Pickup']={date:{start:'2027-01-02T10:00:00+07:00'}};page.properties['Scheduled Return']={date:{start:'2027-01-04T18:00:00+07:00'}};page.properties['Return Location']=text('Private return address');
 const {store,requests}=fixture(response(page));
 const r=await store.createBooking({...createDraft,pickupScheduledAt:'2027-01-02T10:00:00+07:00',returnScheduledAt:'2027-01-04T18:00:00+07:00',returnLocation:'Private return address'});
 assert.equal(requests[0].body.properties['Scheduled Pickup'].date.start,'2027-01-02T10:00:00+07:00');
 assert.equal(requests[0].body.properties['Return Location'].rich_text[0].text.content,'Private return address');
 assert.equal(r.returnScheduledAt,'2027-01-04T18:00:00+07:00');assert.equal(r.returnLocation,'Private return address');
});
test("staff booking detail reads authorized customer fields and stable Notion links", async()=>{
  const b=booking("01234567-89ab-cdef-0123-456789abcdef");
  b.properties["Return Location"]=text("Synthetic destination");
  b.properties["Included Accessories"]={multi_select:[{name:"Charger"}]};
  b.properties["Deposit Status"]=select("Deposited");
  const {store,requests}=fixture(response(b),response(b));
  const r=await store.getBooking(b.id);
  assert.equal(r.notionUrl,"https://www.notion.so/0123456789abcdef0123456789abcdef");
  assert.deepEqual(r.includedAccessories,["Charger"]);
  assert.equal(r.returnLocation,"Synthetic destination");
  assert.equal(r.depositStatus,"Deposited");
  await store.updateBooking(b.id,{customer:"Corrected synthetic",customerContact:"new contact",address:"new pickup",returnLocation:null});
  assert.deepEqual(requests[1].body.properties.Customer,{title:[{type:"text",text:{content:"Corrected synthetic"}}]});
  assert.deepEqual(requests[1].body.properties["Return Location"],{rich_text:[]});
});
test("listActiveBookings filters Pending/Renting and falls back to full query on HTTP 400", async()=>{
  const activeRow=booking("active-1");
  const {store,requests}=fixture(
    response({results:[activeRow],has_more:false}),
    {ok:false,status:400,json:async()=>({message:"status type mismatch"})},
    response({results:[activeRow],has_more:false}),
  );
  const first=await store.listActiveBookings();
  assert.equal(first.length,1);
  assert.deepEqual(requests[0].body.filter,{or:[
    {property:"Status",select:{equals:"Pending"}},
    {property:"Status",select:{equals:"Renting"}},
  ]});
  const second=await store.listActiveBookings();
  assert.equal(second.length,1);
  assert.equal(requests[1].body.filter.or.length,2);
  assert.equal(requests[2].body.filter,undefined);
});
