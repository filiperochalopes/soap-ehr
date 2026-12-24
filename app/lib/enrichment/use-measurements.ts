import { useCallback, useEffect, useRef, useState } from "react";

import { fetchJson } from "~/lib/fetch-json";
import type { ReviewDecision, ReviewFailureCode } from "./review";
import type { MeasurementsResponse, MeasurementView } from "./series";

const PENDING_RETRY_MS = 1500;
const PENDING_RETRIES = 6;

export type ReviewOutcome = { ok: true } | { code: ReviewFailureCode | "network"; ok: false };

/**
 * The measurements of a patient, loaded apart from the chart route: whatever happens here leaves the note being written
 * untouched. Keeps the last good answer when a refresh fails, and ignores answers that arrive late.
 */
export function useMeasurements(patientId: number, notesKey: string) {
  const url = `/patients/${patientId}/measurements`;
  const [data, setData] = useState<MeasurementsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const latest = useRef(0);
  const retryKeys = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    const request = ++latest.current;
    const result = await fetchJson<MeasurementsResponse>(url);
    if (request !== latest.current) {
      return null;
    }
    setFailed(!result.ok);
    if (result.ok) {
      setData(result.data);
      return result.data;
    }
    return null;
  }, [url]);

  useEffect(() => {
    let timer: number | undefined;
    let tries = 0;
    let stopped = false;
    const run = async () => {
      const response = await load();
      // a note just saved is read in the background: look again a few times, then leave it to the next visit
      if (!stopped && response?.pending && tries < PENDING_RETRIES) {
        tries += 1;
        timer = window.setTimeout(() => void run(), PENDING_RETRY_MS);
      } else if (!stopped) {
        setWaiting(false);
      }
    };
    setWaiting(true);
    void run();
    return () => {
      stopped = true;
      latest.current += 1;
      window.clearTimeout(timer);
    };
  }, [load, notesKey]);

  const review = useCallback(
    async (measurement: MeasurementView, decision: ReviewDecision): Promise<ReviewOutcome> => {
      // the same attempt repeated after a network failure must reach the server as the same request
      const attempt = `${measurement.id}:${measurement.revision}:${decision}`;
      const idempotencyKey = retryKeys.current.get(attempt) ?? crypto.randomUUID();
      retryKeys.current.set(attempt, idempotencyKey);
      const result = await fetchJson<{ error?: ReviewFailureCode }>(url, {
        body: JSON.stringify({
          compositionVersionId: measurement.compositionVersionId,
          decision,
          expectedRevision: measurement.revision,
          idempotencyKey,
          observationId: measurement.id,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      if (result.ok || result.data?.error) {
        await load(); // also after a refusal: what is on screen is out of date
      }
      return result.ok ? { ok: true } : { code: result.data?.error ?? "network", ok: false };
    },
    [load, url],
  );

  return { data, failed, reload: load, review, waiting };
}
