const INVENTORY_PROPERTIES = ["Camera", "Price / Day", "Status", "Condition"];
const ALL_INVENTORY_PROPERTIES=[...INVENTORY_PROPERTIES,"Price 3+ Days","Price 5+ Days","Price 7+ Days","Legacy","Battery type","Owner"];
const BOOKING_PROPERTIES = [
  "Cameras", "Rental Dates", "Status", "Pickup Method", "Return Method",
  "Booking Ref", "Quoted Amount", "Amount Paid", "Payment Status",
  "Picked Up At", "Returned At", "Total Revenue",
];

const OPTIONAL_BOOKING_PROPERTIES=["Scheduled Pickup","Scheduled Return","Customer","Customer Contact","Address","Return Location","Included Accessories","Deposit Status","Deposit Amount","Terms Accepted","Return Due Date","Reschedule Deadline","Customer's ID","Base Promo","Review Promo"];
const ALL_BOOKING_PROPERTIES=[...BOOKING_PROPERTIES,...OPTIONAL_BOOKING_PROPERTIES];
const PROPERTY_TYPES = {
  Camera: ["title"],
  "Price / Day": ["number"],
  Status: ["status", "select"],
  Condition: ["status", "select", "rich_text"],
  Cameras: ["relation"],
  "Rental Dates": ["date"],
  "Pickup Method": ["select"],
  "Return Method": ["select"],
  "Booking Ref": ["rich_text"],
  "Quoted Amount": ["number"],
  "Amount Paid": ["number"],
  "Payment Status": ["select"],
  "Picked Up At": ["date"],
  "Returned At": ["date"],
  "Total Revenue": ["formula"],
};

const BOOKING_STATUSES = ["Pending", "Renting", "Completed", "Cancelled"];
const PAYMENT_STATUSES = ["Unpaid", "Partial", "Paid"];
const METHODS = ["LM / Grab / Flash", "EMS", "In person pickup"];
const normalizeMethod = (v) => (v === "Line Man / Grab" ? "LM / Grab / Flash" : v);
const DEPOSIT_STATUSES = ["Pending", "With-Customer", "Returned"];
const CUSTOMER_ID_STATUSES = ["Not Taken", "Taken", "Deleted"];
const BASE_PROMOS = ["Student 10%", "Congrats 20%"];
const REVIEW_PROMOS = ["Review Story 10%", "Review Post 20%"];

class NotionStoreError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "NotionStoreError";
    this.status = status;
  }
}

const invalid = () => new NotionStoreError("Invalid Notion store input", 400);
const malformed = () => new NotionStoreError("Unexpected Notion response", 502);
const has = (object, key) => Object.hasOwn(object, key);
const nonempty = (value) => typeof value === "string" && value.trim().length > 0;

function requiredText(value) {
  if (!nonempty(value) || value.length > 2000) throw invalid();
  return value;
}
function textProperty(value, allowNull = false) {
  if (allowNull && value === null) return { rich_text: [] };
  return { rich_text: [{ type: "text", text: { content: requiredText(value) } }] };
}
function selectProperty(value, options, allowNull = false) {
  if (allowNull && value === null) return { select: null };
  if (!options.includes(value)) throw invalid();
  return { select: { name: value } };
}
function numberProperty(value, allowNull = false) {
  if (allowNull && value === null) return { number: null };
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw invalid();
  return { number: value };
}
function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(Date.parse(value.slice(0, 10))).toISOString().slice(0, 10) === value.slice(0, 10);
}
function dateProperty(value) {
  if (value !== null && !validDate(value)) throw invalid();
  return { date: value === null ? null : { start: value } };
}
function rangeProperty(start, end) {
  if (!validDate(start) || !validDate(end) || Date.parse(end) < Date.parse(start)) throw invalid();
  return { date: { start, end } };
}
function relationProperty(ids) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100 ||
      !ids.every(nonempty) || new Set(ids).size !== ids.length) throw invalid();
  return { relation: ids.map((id) => ({ id })) };
}
function propertyText(property) {
  const items = property?.title ?? property?.rich_text;
  if (!Array.isArray(items)) return null;
  const value = items.map((item) => item?.plain_text ?? item?.text?.content ?? "").join("");
  return value || null;
}
function selection(property) {
  return property?.select?.name ?? property?.status?.name ?? null;
}
function numeric(property) {
  return typeof property?.number === "number" && Number.isFinite(property.number) ? property.number : null;
}
function pageId(page, requiredProperties) {
  if (!nonempty(page?.id) || !page.properties || typeof page.properties !== "object"
      || Array.isArray(page.properties)) throw malformed();
  // Explicit nulls *within* the Notion property object are legitimate historical blanks;
  // absent or malformed property objects indicate an incomplete schema/response.
  for (const name of requiredProperties) {
    const value = page.properties[name];
    if (!has(page.properties, name) || !value || typeof value !== "object" || Array.isArray(value)
        || !PROPERTY_TYPES[name].some((type) => has(value, type))) {
      throw malformed();
    }
  }
  return page.id;
}
export function notionPageUrl(id) {
  if (typeof id !== "string") return null;
  const compact=id.replace(/-/g,"");
  return /^[0-9a-f]{32}$/i.test(compact)? "https://www.notion.so/"+compact : null;
}
const notionUrl = notionPageUrl;
function normalizeInventory(page) {
  const id = pageId(page, INVENTORY_PROPERTIES);
  const p = page.properties;
  return {
    id,
    name: propertyText(p.Camera),
    pricePerDay: numeric(p["Price / Day"]),
    ...(has(p,"Price 3+ Days")?{pricePerDay3Plus:numeric(p["Price 3+ Days"])}:{}),
    ...(has(p,"Price 5+ Days")?{pricePerDay5Plus:numeric(p["Price 5+ Days"])}:{}),
    ...(has(p,"Price 7+ Days")?{pricePerDay7Plus:numeric(p["Price 7+ Days"])}:{}),
    ...(has(p,"Legacy")&&typeof p.Legacy?.checkbox==="boolean"?{legacy:p.Legacy.checkbox}:{}),
    status: selection(p.Status),
    condition: selection(p.Condition) ?? propertyText(p.Condition),
    ...(has(p,"Battery type")?{batteryType:selection(p["Battery type"])}:{}),
    ...(has(p,"Owner")?{owner:selection(p.Owner)}:{}),
    ...(notionUrl(id)?{notionUrl:notionUrl(id)}:{}),
  };
}
function normalizeBooking(page) {
  const id = pageId(page, BOOKING_PROPERTIES);
  const p = page.properties;
  const relation = p.Cameras;
  // Never silently expose truncated relations as complete inventory assignments.
  if (relation?.has_more === true) throw malformed();
  if (!Array.isArray(relation.relation)) throw malformed();
  const cameraIds = relation.relation.map((entry) => entry?.id);
  if (!cameraIds.every(nonempty)) throw malformed();
  const formula = p["Total Revenue"]?.formula;
  return {
    id,
    ref: propertyText(p["Booking Ref"]),
    cameraIds,
    startDate: p["Rental Dates"]?.date?.start ?? null,
    endDate: p["Rental Dates"]?.date?.end ?? p["Rental Dates"]?.date?.start ?? null,
    status: selection(p.Status),
    pickupMethod: selection(p["Pickup Method"]),
    returnMethod: selection(p["Return Method"]),
    quotedAmount: numeric(p["Quoted Amount"]),
    amountPaid: numeric(p["Amount Paid"]),
    paymentStatus: selection(p["Payment Status"]),
    pickedUpAt: p["Picked Up At"]?.date?.start ?? null,
    returnedAt: p["Returned At"]?.date?.start ?? null,
    ...(Object.hasOwn(p,'Scheduled Pickup')?{pickupScheduledAt:p['Scheduled Pickup']?.date?.start??null}:{}),
    ...(Object.hasOwn(p,'Scheduled Return')?{returnScheduledAt:p['Scheduled Return']?.date?.start??null}:{}),
    totalRevenueEstimate: typeof formula?.string === "string" ? formula.string || null : null,
    ...(has(p,"Customer")?{customer:propertyText(p.Customer)}:{}),
    ...(has(p,"Customer Contact")?{customerContact:propertyText(p["Customer Contact"])}:{}),
    ...(has(p,"Address")?{address:propertyText(p.Address)}:{}),
    ...(has(p,"Return Location")?{returnLocation:propertyText(p["Return Location"])}:{}),
    ...(has(p,"Included Accessories")?{includedAccessories:Array.isArray(p["Included Accessories"]?.multi_select)?p["Included Accessories"].multi_select.map(x=>x?.name).filter(nonempty):[]}:{}),
    ...(has(p,"Deposit Status")?{depositStatus:selection(p["Deposit Status"])}:{}),
    ...(has(p,"Deposit Amount")?{depositAmount:numeric(p["Deposit Amount"])}:{}),
    ...(has(p,"Terms Accepted")&&typeof p["Terms Accepted"]?.checkbox==="boolean"?{termsAccepted:p["Terms Accepted"].checkbox}:{}),
    ...(has(p,"Return Due Date")?{returnDueDate:p["Return Due Date"]?.formula?.date?.start??null}:{}),
    ...(has(p,"Reschedule Deadline")?{rescheduleDeadline:p["Reschedule Deadline"]?.formula?.date?.start??null}:{}),
    ...(has(p,"Customer's ID")?{customerIdStatus:selection(p["Customer's ID"])}:{}),
    ...(has(p,"Base Promo")?{basePromo:selection(p["Base Promo"])}:{}),
    ...(has(p,"Review Promo")?{reviewPromo:selection(p["Review Promo"])}:{}),
    ...(notionUrl(id)?{notionUrl:notionUrl(id)}:{}),
  };
}

const patchConverters = {
  customer: ["Customer", (value)=>({title:[{type:"text",text:{content:requiredText(value)}}]})],
  customerContact: ["Customer Contact", (value)=>textProperty(value,true)],
  address: ["Address", (value)=>textProperty(value,true)],
  returnLocation: ["Return Location", (value)=>textProperty(value,true)],
  cameraIds: ["Cameras", relationProperty],
  pickupMethod: ["Pickup Method", (value) => selectProperty(value, METHODS, true)],
  returnMethod: ["Return Method", (value) => selectProperty(value, METHODS, true)],
  quotedAmount: ["Quoted Amount", (value) => numberProperty(value, true)],
  amountPaid: ["Amount Paid", (value) => numberProperty(value, true)],
  paymentStatus: ["Payment Status", (value) => selectProperty(value, PAYMENT_STATUSES, true)],
  pickedUpAt: ["Picked Up At", dateProperty],
  returnedAt: ["Returned At", dateProperty],
  pickupScheduledAt: ["Scheduled Pickup", dateProperty],
  returnScheduledAt: ["Scheduled Return", dateProperty],
  depositAmount: ["Deposit Amount", (value) => numberProperty(value, true)],
  depositStatus: ["Deposit Status", (value) => selectProperty(value, DEPOSIT_STATUSES, true)],
  customerIdStatus: ["Customer's ID", (value) => { if (!CUSTOMER_ID_STATUSES.includes(value)) throw invalid(); return { status: { name: value } }; }],
  termsAccepted: ["Terms Accepted", (value) => { if (typeof value !== "boolean") throw invalid(); return { checkbox: value }; }],
  basePromo: ["Base Promo", (value) => selectProperty(value, BASE_PROMOS, true)],
  reviewPromo: ["Review Promo", (value) => selectProperty(value, REVIEW_PROMOS, true)],
  status: ["Status", (value) => selectProperty(value, BOOKING_STATUSES)],
};

export function createNotionStore(config, { fetchImpl = fetch } = {}) {
  if (!config || !nonempty(config.notionToken) || !nonempty(config.inventoryDataSourceId)
      || !nonempty(config.bookingsDataSourceId) || typeof fetchImpl !== "function") {
    throw invalid();
  }

  const { notionToken, inventoryDataSourceId, bookingsDataSourceId, notionVersion = "2026-03-11" } = config;
  if (!nonempty(notionVersion)) throw invalid();

  function filteredPath(path, properties) {
    const params = new URLSearchParams();
    for (const property of properties) params.append("filter_properties", property);
    return `${path}?${params}`;
  }

  async function request(path, method = "GET", body) {
    const signal = AbortSignal.timeout(15_000);
    try {
      const response = await fetchImpl(`https://api.notion.com/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${notionToken}`,
          "Notion-Version": notionVersion,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        signal,
      });
      if (!response?.ok) {
        const status = Number.isInteger(response?.status) && response.status >= 400 && response.status <= 599
          ? response.status : 502;
        throw new NotionStoreError(`Notion request failed (HTTP ${status})`, status);
      }
      let data;
      try { data = await response.json(); }
      catch { throw malformed(); }
      if (!data || typeof data !== "object") throw malformed();
      return data;
    } catch (error) {
      if (error instanceof NotionStoreError) throw error;
      if (signal.aborted || error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw new NotionStoreError("Notion request timed out", 504);
      }
      throw new NotionStoreError("Notion request could not be completed", 502);
    }
  }

  async function queryAll(id, properties, normalize, filter) {
    const path = filteredPath(`/data_sources/${encodeURIComponent(id)}/query`, properties);
    const items = [];
    const cursors = new Set();
    let cursor;
    do {
      const body = { page_size: 100 };
      if (filter !== undefined) body.filter = filter;
      if (cursor !== undefined) body.start_cursor = cursor;
      const data = await request(path, "POST", body);
      if (!Array.isArray(data.results) || typeof data.has_more !== "boolean") throw malformed();
      if (has(data, "request_status") &&
          (typeof data.request_status === "string" ? data.request_status : data.request_status?.type) !== "complete") {
        throw malformed();
      }
      items.push(...data.results.map(normalize));
      if (!data.has_more) break;
      cursor = data.next_cursor;
      if (!nonempty(cursor) || cursors.has(cursor) || cursors.size >= 1000) throw malformed();
      cursors.add(cursor);
    } while (true);
    return items;
  }

  function pagePath(id) {
    return `/pages/${encodeURIComponent(requiredText(id))}`;
  }

  return {
    listInventory() {
      return queryAll(inventoryDataSourceId, ALL_INVENTORY_PROPERTIES, normalizeInventory);
    },
    listBookings() {
      return queryAll(bookingsDataSourceId, ALL_BOOKING_PROPERTIES, normalizeBooking);
    },
    async listActiveBookings() {
      const filter = {
        or: [
          { property: "Status", select: { equals: "Pending" } },
          { property: "Status", select: { equals: "Renting" } },
        ],
      };
      try {
        return await queryAll(bookingsDataSourceId, ALL_BOOKING_PROPERTIES, normalizeBooking, filter);
      } catch (error) {
        if (error instanceof NotionStoreError && error.status === 400) {
          return queryAll(bookingsDataSourceId, ALL_BOOKING_PROPERTIES, normalizeBooking);
        }
        throw error;
      }
    },
    async getBooking(id) {
      return normalizeBooking(await request(filteredPath(pagePath(id), ALL_BOOKING_PROPERTIES)));
    },
    async createBooking(draft) {
      if (!draft || typeof draft !== "object") throw invalid();
      const properties = {
        "Booking Ref": textProperty(draft.ref),
        Customer: { title: [{ type: "text", text: { content: requiredText(draft.customer) } }] },
        Cameras: relationProperty(draft.cameraIds),
        "Rental Dates": rangeProperty(draft.startDate, draft.endDate),
        "Pickup Method": selectProperty(draft.pickupMethod, METHODS),
        "Return Method": selectProperty(draft.returnMethod, METHODS),
        "Quoted Amount": numberProperty(draft.quotedAmount),
        Status: selectProperty("Pending", BOOKING_STATUSES),
        // No evidence of payment was supplied at booking creation.
        "Payment Status": selectProperty(null, PAYMENT_STATUSES, true),
      };
      if (draft.customerContact != null) properties["Customer Contact"] = textProperty(draft.customerContact);
      if (draft.address != null) properties.Address = textProperty(draft.address);
      if (draft.returnLocation != null) properties["Return Location"] = textProperty(draft.returnLocation);
      if (draft.pickupScheduledAt != null) properties["Scheduled Pickup"] = dateProperty(draft.pickupScheduledAt);
      if (draft.returnScheduledAt != null) properties["Scheduled Return"] = dateProperty(draft.returnScheduledAt);
      if (draft.depositAmount != null) properties["Deposit Amount"] = numberProperty(draft.depositAmount);
      if (typeof draft.termsAccepted === "boolean") properties["Terms Accepted"] = { checkbox: draft.termsAccepted };
      if (draft.basePromo != null) properties["Base Promo"] = selectProperty(draft.basePromo, BASE_PROMOS, true);
      if (draft.reviewPromo != null) properties["Review Promo"] = selectProperty(draft.reviewPromo, REVIEW_PROMOS, true);
      return normalizeBooking(await request("/pages", "POST", {
        parent: { type: "data_source_id", data_source_id: bookingsDataSourceId },
        icon: { type: "external", external: { url: "https://www.notion.so/icons/user_gray.svg" } },
        properties,
      }));
    },
    async updateBooking(id, patch) {
      if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length) throw invalid();
      const properties = {};
      for (const key of Object.keys(patch)) {
        if (key === "startDate" || key === "endDate") continue;
        if (!has(patchConverters, key)) throw invalid();
        const [name, converter] = patchConverters[key];
        properties[name] = converter(patch[key]);
      }
      if (has(patch, "startDate") || has(patch, "endDate")) {
        if (!(has(patch, "startDate") && has(patch, "endDate"))) throw invalid();
        properties["Rental Dates"] = rangeProperty(patch.startDate, patch.endDate);
      }
      return normalizeBooking(await request(pagePath(id), "PATCH", { properties }));
    },
  };
}
