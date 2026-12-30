import { pickCity, unsupportedCityMessage } from "@/lib/discovery";
import type { LatLng } from "@/lib/types";
import { hotelsNearStop } from "@/lib/server/hotels";
import { readBoundedJson } from "@/lib/server/plan-http";

function toLatLng(value: unknown): LatLng | null {
  if (!value || typeof value !== "object") return null;
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/** 路线第一站的周边住宿。body: { cityName, stopName, stopPosition:{lat,lng} } */
export async function POST(request: Request) {
  const parsed = await readBoundedJson(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body as { cityName?: unknown; stopName?: unknown; stopPosition?: unknown };

  const cityName = pickCity(body.cityName);
  if (!cityName) {
    return Response.json({ error: unsupportedCityMessage(body.cityName) }, { status: 400 });
  }
  const stopName = typeof body.stopName === "string" ? body.stopName.trim() : "";
  if (!stopName || stopName.length > 40 || /[\u0000-\u001f]/.test(stopName)) {
    return Response.json({ error: "stopName 需要是 1–40 个字的站点名。" }, { status: 400 });
  }
  const stopPosition = toLatLng(body.stopPosition);
  if (!stopPosition) {
    return Response.json({ error: "stopPosition 需要是合法的 {lat,lng}。" }, { status: 400 });
  }

  const result = await hotelsNearStop(cityName, stopName, stopPosition);
  return Response.json(result, { status: result.ok ? 200 : 502 });
}