export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const MAX_BYTES = 512 * 1024;
export const MAX_DEAL_BYTES = 1024 * 1024;
export const MAX_SITE_NAME = 160;
export const WORKBOOK_FILENAME = "Development-Pro-Forma.xlsx";

export function isMasterDescriptor(row, owner) {
  return !!owner && row?.owner_id === owner && Number.isInteger(row.byte_count)
    && row.byte_count > 0 && row.byte_count <= MAX_BYTES;
}

export function normalizeSiteName(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_SITE_NAME);
}

export function isSiteRecord(row, owner) {
  return !!owner && typeof row?.id === "string" && row.id.length > 0
    && row.owner_id === owner
    && normalizeSiteName(row.site_name).length > 0
    && Number.isInteger(row.byte_count)
    && row.byte_count >= 4 && row.byte_count <= MAX_DEAL_BYTES;
}

export function isSitePayload(row, owner) {
  return isSiteRecord(row, owner) && typeof row.xlsx_base64 === "string" && row.xlsx_base64.length > 0;
}

export function workbookBytes(base64, size, maxBytes = MAX_BYTES) {
  if (typeof base64 !== "string" || !Number.isInteger(size) || size < 4 || size > maxBytes
    || base64.length !== 4 * Math.ceil(size / 3) || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error("Invalid workbook payload");
  }
  const text = atob(base64);
  if (text.length !== size || !text.startsWith("PK\x03\x04")) throw new Error("Invalid workbook bytes");
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

export function bytesToWorkbookBase64(bytes, maxBytes = MAX_DEAL_BYTES) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes.length > maxBytes) {
    throw new Error("Workbook file size is out of bounds.");
  }
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error("Invalid workbook bytes.");
  }
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(binary);
}

export function siteExportFilename(siteName) {
  const clean = normalizeSiteName(siteName)
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  if (!clean) return WORKBOOK_FILENAME;
  if (/pro-forma$/i.test(clean)) return `${clean}.xlsx`;
  return `${clean}-Pro-Forma.xlsx`;
}

export function formatShortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatSavedTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const sameDay = new Date().toDateString() === d.toDateString();
  if (sameDay) {
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  return d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function downloadMasterCopy(base64, size) {
  downloadExcelBytes(workbookBytes(base64, size), WORKBOOK_FILENAME);
}

export function downloadExcelBytes(bytes, filename = WORKBOOK_FILENAME) {
  const blob = new Blob([bytes], { type: XLSX_MIME });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename || WORKBOOK_FILENAME;
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}
