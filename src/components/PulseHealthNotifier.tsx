import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useI18n } from "@/components/LanguageProvider";

type PulseStatus = "connected" | "idle" | "slow" | "failed";

type PulseConnector = {
  connector_type: "mcp" | "llm";
  connector_id: string;
  name: string;
  status: PulseStatus;
};

type PulseResponse = {
  ok: boolean;
  connectors?: PulseConnector[];
};

const PULSE_WATCH_MS = 30_000;

export function PulseHealthNotifier() {
  const { t } = useI18n();
  const previousStatuses = useRef<Map<string, PulseStatus> | null>(null);

  useEffect(() => {
    let cancelled = false;

    const checkPulse = async () => {
      try {
        const res = await fetch("/api/pulse");
        if (!res.ok) return;
        const data = (await res.json()) as PulseResponse;
        const connectors = data.connectors ?? [];
        const next = new Map<string, PulseStatus>();

        for (const connector of connectors) {
          const key = `${connector.connector_type}:${connector.connector_id}`;
          next.set(key, connector.status);
          const previous = previousStatuses.current?.get(key);
          if (previous && previous !== "failed" && connector.status === "failed" && !cancelled) {
            toast.warning(t("pulseNotifier.title"), {
              description: `${connector.name} · ${t("pulseNotifier.description")}`,
              action: {
                label: t("pulse.viewPulse"),
                onClick: () => {
                  window.location.assign("/settings");
                },
              },
            });
          }
        }

        previousStatuses.current = next;
      } catch {
        /* Notification best effort uniquement. */
      }
    };

    void checkPulse();
    const timer = window.setInterval(() => {
      void checkPulse();
    }, PULSE_WATCH_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [t]);

  return null;
}
