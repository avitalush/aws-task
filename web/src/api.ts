// All calls to upload-api. Types come from @app/shared, so the API and the UI cannot drift.
import type {
  ApiError,
  RejectedRow,
  ReportDetails,
  ReportListItem,
  UploadAccepted,
} from "@app/shared";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new Error("Cannot reach the server.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new Error(body?.error?.message ?? `Request failed (${res.status}).`);
  }
  return (await res.json()) as T;
}

export const listReports = () => request<ReportListItem[]>("/reports");
export const getReport = (id: string) =>
  request<ReportDetails>(`/reports/${id}`);
export const getRejected = (id: string) =>
  request<RejectedRow[]>(`/reports/${id}/rejected`);

export function uploadFile(file: File) {
  const form = new FormData();
  form.append("file", file);
  return request<UploadAccepted>("/reports", { method: "POST", body: form });
}
