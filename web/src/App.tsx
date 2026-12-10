import { useCallback, useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import type { RejectedRow, ReportDetails, ReportListItem } from "@app/shared";
import * as api from "./api";

const ACTIVE = ["QUEUED", "PROCESSING"];

// The API sends integer agorot. Dividing by 100 happens only here, for display.
const ils = (agorot: number) =>
  (agorot / 100).toLocaleString("he-IL", {
    style: "currency",
    currency: "ILS",
  });

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

interface UploadResult {
  name: string;
  ok: boolean;
  text: string;
}

function Upload({ onUploaded }: { onUploaded: () => void }) {
  const [results, setResults] = useState<UploadResult[]>([]);
  const [busy, setBusy] = useState(false);

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    setBusy(true);
    // One request per file: each file is its own report, and one bad file does not stop the others.
    const out = await Promise.all(
      files.map(async (file): Promise<UploadResult> => {
        if (!/\.csv$/i.test(file.name))
          return {
            name: file.name,
            ok: false,
            text: "Only .csv files are accepted.",
          };
        try {
          await api.uploadFile(file);
          return {
            name: file.name,
            ok: true,
            text: "Uploaded. Processing in the background.",
          };
        } catch (error) {
          return { name: file.name, ok: false, text: messageOf(error) };
        }
      }),
    );
    setResults(out);
    setBusy(false);
    onUploaded();
  }

  return (
    <section>
      <h2>Upload expense reports</h2>
      <input
        type="file"
        accept=".csv"
        multiple
        disabled={busy}
        onChange={(e) => void onChange(e)}
      />
      <ul className="results">
        {results.map((r, i) => (
          <li key={i} className={r.ok ? "ok" : "bad"}>
            {r.name}: {r.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Details({ item }: { item: ReportListItem }) {
  const [report, setReport] = useState<ReportDetails | null>(null);
  const [rejected, setRejected] = useState<RejectedRow[]>([]);
  const [error, setError] = useState("");

  // Runs again when the status in the list changes, so the details follow the polling.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const details = await api.getReport(item.reportId);
        const rows =
          details.status === "COMPLETED" && (details.rejectedCount ?? 0) > 0
            ? await api.getRejected(item.reportId)
            : [];
        if (!cancelled) {
          setReport(details);
          setRejected(rows);
          setError("");
        }
      } catch (e) {
        if (!cancelled) setError(messageOf(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [item.reportId, item.status]);

  if (error) return <p className="bad">{error}</p>;
  if (!report) return <p>Loading...</p>;

  return (
    <section>
      <h2>Report details</h2>
      <p>
        Status:{" "}
        <span className={`badge ${report.status}`}>{report.status}</span>
      </p>
      {report.status === "FAILED" && (
        <p className="bad">
          {report.errorMessage} ({report.errorCode})
        </p>
      )}
      {report.status === "COMPLETED" && (
        <>
          <p className="total">Total: {ils(report.totalIlsAgorot ?? 0)}</p>
          <p>
            Accepted rows: {report.acceptedCount ?? 0}, rejected rows:{" "}
            {report.rejectedCount ?? 0}
          </p>
          <h3>By category</h3>
          <table>
            <tbody>
              {Object.entries(report.byCategory ?? {}).map(
                ([category, agorot]) => (
                  <tr key={category}>
                    <td>{category}</td>
                    <td className="num">{ils(agorot)}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          <h3>Rejected rows</h3>
          {rejected.length === 0 ? (
            <p>None.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {rejected.map((row, i) => (
                  <tr key={i}>
                    <td className="num">{row.line}</td>
                    <td>
                      {row.reason} <small>({row.code})</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

export default function App() {
  const [reports, setReports] = useState<ReportListItem[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setReports(await api.listReports());
      setError("");
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Poll every 2 seconds only while some report is not finished. The user is never blocked.
  const hasActive = reports.some((r) => ACTIVE.includes(r.status));
  useEffect(() => {
    if (!hasActive) return;
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [hasActive, refresh]);

  const current = reports.find((r) => r.reportId === selected);

  return (
    <main>
      <h1>Expense reports</h1>
      <Upload onUploaded={() => void refresh()} />
      <section>
        <h2>Reports</h2>
        {error && <p className="bad">{error}</p>}
        {reports.length === 0 ? (
          <p>No reports yet.</p>
        ) : (
          <table className="list">
            <thead>
              <tr>
                <th>File</th>
                <th>Status</th>
                <th>Uploaded</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr
                  key={r.reportId}
                  className={r.reportId === selected ? "selected" : ""}
                  onClick={() => setSelected(r.reportId)}
                >
                  <td>{r.fileName}</td>
                  <td>
                    <span className={`badge ${r.status}`}>{r.status}</span>
                  </td>
                  <td>{new Date(r.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {current && <Details key={current.reportId} item={current} />}
    </main>
  );
}
