export const STANDARD_TASK_PRODUCTS = [
  { id: "BHIV", name: "BHIV Enterprise Operating System" },
  { id: "NIYANTRAN", name: "Niyantran Task Workflow Engine" },
  { id: "PARIKSHAK", name: "Parikshak Engineering Review Runtime" },
  { id: "TRINETRA", name: "TRINETRA Monitoring & Activity Engine" },
  { id: "TANTRA", name: "Tantra Orchestration Bridge" },
  { id: "VAJRA", name: "Vajra Trust & Provenance Core" },
  { id: "ROBOTICS", name: "Robotics Hardware, Firmware & Autonomy" },
  { id: "LAW", name: "Legal, Compliance & Contract Review" },
  { id: "INTERNSHIP", name: "Cross-Functional Intern Evaluation Track" },
];

/**
 * Merges standard known task products with dynamic products returned by /api/knowledge/products.
 */
export function mergeAvailableProducts(apiProducts) {
  const byId = new Map(STANDARD_TASK_PRODUCTS.map((p) => [p.id, p]));
  if (Array.isArray(apiProducts)) {
    for (const item of apiProducts) {
      const id = (typeof item === "string" ? item : item?.product_id || item?.id || "").trim().toUpperCase();
      if (!id) continue;
      if (!byId.has(id)) {
        const name = (typeof item === "object" && (item.name || item.product_name)) || id;
        byId.set(id, { id, name });
      }
    }
  }
  return Array.from(byId.values());
}

/**
 * Infers a known product ID from raw WhatsApp / intake instruction text when present.
 */
export function detectProductFromText(text) {
  const raw = (text || "").trim();
  if (!raw) return null;

  const explicitMatch = raw.match(/\bPRODUCT(?:\s*ID)?\s*[:=-]\s*([A-Za-z0-9_-]{2,32})/i);
  if (explicitMatch) {
    const candidate = explicitMatch[1].trim().toUpperCase();
    if (STANDARD_TASK_PRODUCTS.some((p) => p.id === candidate)) {
      return candidate;
    }
  }

  for (const prod of STANDARD_TASK_PRODUCTS) {
    if (prod.id === "BHIV") continue; // Prefer specific sub-product match before defaulting to BHIV
    const re = new RegExp(`\\b${prod.id}\\b`, "i");
    if (re.test(raw)) return prod.id;
  }

  return /\bBHIV\b/i.test(raw) ? "BHIV" : null;
}

export function normalizeProductCode(raw) {
  return (raw || "")
    .toString()
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-")
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 32);
}

/**
 * Fetches dynamic product IDs from /knowledge/products and merges with STANDARD_TASK_PRODUCTS.
 */
export async function fetchAvailableTaskProducts({ apiUrl, token }) {
  try {
    const res = await fetch(`${apiUrl}/knowledge/products`, {
      headers: token ? { "x-auth-token": token, Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return STANDARD_TASK_PRODUCTS;
    const data = await res.json();
    const list = Array.isArray(data?.products) ? data.products : Array.isArray(data) ? data : [];
    return mergeAvailableProducts(list);
  } catch {
    return STANDARD_TASK_PRODUCTS;
  }
}

