import fs from "node:fs/promises";
import { ensureParentDirectory, fileExists } from "./config.js";
import type { PublishedPostLogEntry, StoredToken } from "./types.js";

export async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  if (!(await fileExists(filePath))) {
    return fallback;
  }

  const raw = await fs.readFile(filePath, "utf8");
  if (!raw.trim()) {
    return fallback;
  }

  return JSON.parse(raw) as T;
}

export async function writeJsonFile(filePath: string, value: unknown): Promise<void> {
  await ensureParentDirectory(filePath);
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export async function loadStoredToken(filePath: string): Promise<StoredToken | null> {
  return readJsonFile<StoredToken | null>(filePath, null);
}

export async function saveStoredToken(filePath: string, token: StoredToken): Promise<void> {
  await writeJsonFile(filePath, token);
}

export async function loadPostLog(filePath: string): Promise<PublishedPostLogEntry[]> {
  return readJsonFile<PublishedPostLogEntry[]>(filePath, []);
}

export async function appendPostLog(filePath: string, entry: PublishedPostLogEntry): Promise<void> {
  const existing = await loadPostLog(filePath);
  existing.push(entry);
  await writeJsonFile(filePath, existing);
}
