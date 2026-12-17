import { unzipSync } from "fflate";
import { readSheet } from "read-excel-file/node";
import writeXlsxFile from "write-excel-file/node";
import { maxImportRows, type ImportRow } from "./jobs";

export const templateVersion = "v1";
export const templateFileName = `user-import-template-${templateVersion}.xlsx`;
export const maxImportBytes = 1024 * 1024;
const columns = ["email", "firstName", "lastName", "roles"] as const;
const dataSheet = "users";
// An .xlsx is a zip; refuse archives that would expand far beyond any real template.
const maxUnzippedBytes = 20 * 1024 * 1024;
const maxZipEntries = 100;

/** An error whose message is safe to show the operator. */
export class ImportFileError extends Error {}

export async function buildTemplate(): Promise<Buffer> {
  return writeXlsxFile([
    {
      sheet: dataSheet,
      data: [columns.map((value) => ({ value, fontWeight: "bold" as const }))],
      columns: [{ width: 36 }, { width: 18 }, { width: 18 }, { width: 30 }],
    },
    {
      sheet: "about",
      data: [
        [{ value: `FusionAuth user import template ${templateVersion}`, fontWeight: "bold" as const }],
        [{ value: "Fill one new user per row on the users sheet. Keep the header row unchanged." }],
        [{ value: "email is required. firstName and lastName are optional." }],
        [{ value: "roles is optional: comma-separated role names of the application chosen in the import screen." }],
        [{ value: "Tenant and application are chosen in the import screen. Passwords are not accepted." }],
      ],
      columns: [{ width: 100 }],
    },
  ]).toBuffer();
}

function checkArchive(buffer: Uint8Array): void {
  let entries = 0;
  let unzipped = 0;
  try {
    // The filter sees each entry's declared size and returns false, so nothing is decompressed here.
    unzipSync(buffer, { filter: (file) => {
      entries += 1;
      unzipped += file.originalSize;
      return false;
    } });
  } catch {
    throw new ImportFileError("The file is not a valid .xlsx workbook");
  }
  if (entries > maxZipEntries || unzipped > maxUnzippedBytes) throw new ImportFileError("The workbook is too large to import");
}

function cellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value).trim();
}

/** Reads the users sheet of the template. Row numbers match the spreadsheet, so the header is row 1. */
export async function parseImportWorkbook(buffer: Buffer): Promise<(ImportRow & { rowNumber: number })[]> {
  if (buffer.byteLength > maxImportBytes) throw new ImportFileError("The file is larger than 1 MB");
  checkArchive(buffer);
  let sheet: unknown[][];
  try {
    sheet = await readSheet(buffer, dataSheet) as unknown[][];
  } catch {
    throw new ImportFileError(`The workbook has no "${dataSheet}" sheet. Start from the downloaded template.`);
  }
  const header = (sheet[0] ?? []).map(cellText);
  while (header.length && !header.at(-1)) header.pop();
  if (header.length !== columns.length || columns.some((column, index) => header[index].toLowerCase() !== column.toLowerCase())) {
    const extra = header.find((name) => /password/i.test(name));
    throw new ImportFileError(extra
      ? "Password columns are not accepted. Start from the downloaded template."
      : `The header row must be exactly: ${columns.join(", ")}`);
  }
  const rows: (ImportRow & { rowNumber: number })[] = [];
  sheet.slice(1).forEach((cells, index) => {
    const values = columns.map((_, column) => cellText(cells[column]));
    if (values.every((value) => !value)) return;
    rows.push({
      rowNumber: index + 2,
      email: values[0],
      firstName: values[1],
      lastName: values[2],
      roles: values[3].split(",").map((role) => role.trim()).filter(Boolean),
    });
  });
  if (!rows.length) throw new ImportFileError("The spreadsheet has no user rows");
  if (rows.length > maxImportRows) throw new ImportFileError(`The spreadsheet has more than ${maxImportRows} user rows`);
  return rows;
}
