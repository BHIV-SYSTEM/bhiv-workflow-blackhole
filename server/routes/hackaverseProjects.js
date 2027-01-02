/**
 * hackaverseProjects.js
 *
 * Read-only bridge: Niyantran Admin Panel -> HackaVerse internal project register.
 *
 * GET /api/hackaverse/projects   (SuperAdmin | Admin | Manager)
 *   Calls HackaVerse  GET {HACKAVERSE_BASE_URL}/api/projects  with the
 *   server-side API key (X-API-Key) and tenant header (X-Tenant-ID), and
 *   returns the register as { success: true, data: [...] }.
 *   This is the reverse direction of the Niyantran -> HackaVerse sync
 *   (HackaVerse pulls /api/projects from Niyantran); nothing is written back.
 *
 * GET /api/hackaverse/status     (SuperAdmin | Admin | Manager)
 *   Reports whether HACKAVERSE_BASE_URL / HACKAVERSE_API_KEY are configured
 *   and whether HackaVerse answers.
 *
 * Env:
 *   HACKAVERSE_BASE_URL   https://hackaverse.blackholeinfiverse.com
 *   HACKAVERSE_API_KEY    server-side HackaVerse API key (HackaVerse API_KEY,
 *                         never the browser-exposed VITE_API_KEY)
 *   HACKAVERSE_TENANT_ID  tenant to read (default: tenant_default)
 */

"use strict";

const express = require("express");
const axios = require("axios");
const auth = require("../middleware/auth");
const { managerOrAboveAuth } = require("../middleware/adminAuth");

const router = express.Router();

const DEFAULT_TENANT = "tenant_default";

function hackaverseConfig() {
  return {
    baseUrl: (process.env.HACKAVERSE_BASE_URL || "").replace(/\/+$/, ""),
    apiKey: process.env.HACKAVERSE_API_KEY || "",
    tenantId: (process.env.HACKAVERSE_TENANT_ID || DEFAULT_TENANT).trim() || DEFAULT_TENANT,
  };
}

async function fetchHackaVerseProjects() {
  const { baseUrl, apiKey, tenantId } = hackaverseConfig();
  const response = await axios.get(`${baseUrl}/api/projects`, {
    headers: {
      "X-API-Key": apiKey,
      "X-Tenant-ID": tenantId,
      Accept: "application/json",
    },
    timeout: 10000,
  });
  const body = response.data;
  const projects = Array.isArray(body) ? body : Array.isArray(body && body.data) ? body.data : [];
  return { projects, tenantId };
}

async function fetchHackaVerseProducts() {
  const { baseUrl, apiKey, tenantId } = hackaverseConfig();
  const headers = { Accept: "application/json", "X-Tenant-ID": tenantId };
  if (apiKey) headers["X-API-Key"] = apiKey;

  const response = await axios.get(`${baseUrl}/api/products`, {
    headers,
    timeout: 10000,
  });
  const body = response.data;
  const products = Array.isArray(body) ? body : Array.isArray(body && body.data) ? body.data : [];
  return products;
}

router.get("/products", auth, managerOrAboveAuth, async (req, res) => {
  const { baseUrl } = hackaverseConfig();
  if (!baseUrl) {
    return res.status(503).json({
      success: false,
      error: "HackaVerse integration is not configured (missing HACKAVERSE_BASE_URL)",
      hint: "Set HACKAVERSE_BASE_URL on the Niyantran server",
    });
  }

  try {
    const products = await fetchHackaVerseProducts();
    return res.json({
      success: true,
      source: "hackaverse",
      data: products,
    });
  } catch (err) {
    const status = err && err.response ? err.response.status : null;
    const rawDetail = err && err.response && err.response.data ? err.response.data.detail : null;
    const detail = rawDetail || (err && err.message) || "unknown error";
    console.error("[HACKAVERSE] product fetch failed:", status || "", detail);
    return res.status(502).json({
      success: false,
      error: `HackaVerse products request failed${status ? ` (HTTP ${status})` : ""}: ${
        typeof detail === "string" ? detail : JSON.stringify(detail)
      }`,
    });
  }
});

router.get("/projects", auth, managerOrAboveAuth, async (req, res) => {
  const { baseUrl, apiKey } = hackaverseConfig();
  const missing = [];
  if (!baseUrl) missing.push("HACKAVERSE_BASE_URL");
  if (!apiKey) missing.push("HACKAVERSE_API_KEY");
  if (missing.length) {
    return res.status(503).json({
      success: false,
      error: `HackaVerse integration is not configured (missing ${missing.join(", ")})`,
      hint: "Set HACKAVERSE_BASE_URL and HACKAVERSE_API_KEY on the Niyantran server",
    });
  }

  try {
    const { projects, tenantId } = await fetchHackaVerseProjects();
    return res.json({
      success: true,
      source: "hackaverse",
      tenant_id: tenantId,
      data: projects,
    });
  } catch (err) {
    const status = err && err.response ? err.response.status : null;
    const rawDetail = err && err.response && err.response.data ? err.response.data.detail : null;
    const detail = rawDetail || (err && err.message) || "unknown error";
    console.error("[HACKAVERSE] project fetch failed:", status || "", detail);
    return res.status(502).json({
      success: false,
      error: `HackaVerse request failed${status ? ` (HTTP ${status})` : ""}: ${
        typeof detail === "string" ? detail : JSON.stringify(detail)
      }`,
    });
  }
});

router.get("/status", auth, managerOrAboveAuth, async (req, res) => {
  const { baseUrl, apiKey, tenantId } = hackaverseConfig();
  const configured = Boolean(baseUrl && apiKey);
  const productsConfigured = Boolean(baseUrl);
  let productsReachable = false;
  let productCount = 0;

  if (productsConfigured) {
    try {
      const products = await fetchHackaVerseProducts();
      productsReachable = true;
      productCount = products.length;
    } catch (_) {
      productsReachable = false;
    }
  }

  if (!configured) {
    return res.json({
      success: true,
      data: {
        configured: false,
        products_configured: productsConfigured,
        products_reachable: productsReachable,
        product_count: productCount,
        tenant_id: tenantId,
        reachable: false,
      },
    });
  }
  try {
    const { projects } = await fetchHackaVerseProjects();
    return res.json({
      success: true,
      data: {
        configured: true,
        products_configured: productsConfigured,
        products_reachable: productsReachable,
        product_count: productCount,
        tenant_id: tenantId,
        reachable: true,
        project_count: projects.length,
      },
    });
  } catch (err) {
    return res.json({
      success: true,
      data: {
        configured: true,
        products_configured: productsConfigured,
        products_reachable: productsReachable,
        product_count: productCount,
        tenant_id: tenantId,
        reachable: false,
        error: (err && err.message) || "unreachable",
      },
    });
  }
});

module.exports = router;
