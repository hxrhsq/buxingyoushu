import type { RestSpotLookup, ToiletLookup, VerifiedItinerary } from "@/lib/types";
import { computeReturnStraightLineMeters } from "./route-progress.ts";
import {
  DEFAULT_PACE_MULTIPLIER,
  minutesLabel,
  paceLabel,
  type PaceMultiplier,
} from "./walk-minutes.ts";

export interface ElderExportInput {
  itinerary: VerifiedItinerary;
  toilets?: ToiletLookup | null;
  restSpots?: RestSpotLookup | null;
  paceMultiplier?: PaceMultiplier;
  limitMinutes?: number | null;
  segmentLimitMeters?: number | null;
}

function roundHours(totalMinutes: number): number {
  return Math.round((totalMinutes / 60) * 10) / 10;
}

function findStopToilet(toilets: ToiletLookup | null | undefined, stopName: string) {
  return toilets?.nearest?.find((item) => item.anchorName === stopName) ?? null;
}

function findStopRest(
  restSpots: RestSpotLookup | null | undefined,
  stopId: string,
  stopName: string,
) {
  return (
    restSpots?.byStop?.find((item) => item.stopId === stopId || item.stopName === stopName) ?? null
  );
}

function findLegRest(restSpots: RestSpotLookup | null | undefined, legIndex: number) {
  return restSpots?.byLeg?.find((item) => item.legIndex === legIndex) ?? null;
}

/**
 * 生成适合直接粘贴进家庭微信群的纯文字行程单（零外部调用）。
 * 所有数字严格取自服务端已核验的行程，不做猜测或夸大。
 */
export function formatElderShareText({
  itinerary,
  toilets = null,
  restSpots = null,
  paceMultiplier = DEFAULT_PACE_MULTIPLIER,
  limitMinutes = null,
  segmentLimitMeters = null,
}: ElderExportInput): string {
  const stops = itinerary.stops;
  const legs = itinerary.legs;
  const totalMin =
    itinerary.totalWalkMinutes + itinerary.totalStayMinutes + itinerary.bufferMinutes;
  const longest = legs.length ? Math.max(...legs.map((leg) => leg.distanceMeters)) : 0;
  const returnMeters = computeReturnStraightLineMeters(itinerary);
  const paceNote =
    paceMultiplier > 1 ? `（按${paceLabel(paceMultiplier)}步速 ${paceMultiplier}× 换算）` : "";

  const lines: string[] = [
    `【步行有数 · 给爸妈的行程单】`,
    `出发集合点：${itinerary.start.name}`,
    `一共去 ${stops.length} 个地方，全程步行 ${itinerary.totalWalkMeters} 米，约 ${itinerary.totalWalkMinutes} 分钟${paceNote}`,
    `算上停留与休息，整趟大约 ${roundHours(totalMin)} 小时`,
  ];

  if (limitMinutes !== null) {
    lines.push(
      itinerary.totalWalkMinutes > limitMinutes
        ? `提醒：总步行约 ${itinerary.totalWalkMinutes} 分钟，超过了说好的 ${minutesLabel(limitMinutes)}`
        : `总步行没有超过说好的 ${minutesLabel(limitMinutes)}`,
    );
  }
  if (segmentLimitMeters !== null) {
    lines.push(
      longest > segmentLimitMeters
        ? `提醒：最长一段连走 ${longest} 米，超过了说好的 ${segmentLimitMeters} 米`
        : `最长一段连走 ${longest} 米，没有超过说好的 ${segmentLimitMeters} 米`,
    );
  }

  lines.push("");

  stops.forEach((stop, index) => {
    const leg = legs[index];
    const toilet = findStopToilet(toilets, stop.name);
    const stopRest = findStopRest(restSpots, stop.flyaiId, stop.name);
    const legRest = findLegRest(restSpots, index);

    lines.push(`${index + 1}. ${stop.name}（停留约 ${stop.stayMinutes} 分钟）`);
    if (leg) {
      const fromText = index === 0 ? "从集合点走过来" : "从上一站走过来";
      lines.push(`   - ${fromText}：${leg.distanceMeters} 米，约 ${leg.durationMinutes} 分钟`);
    }
    if (legRest) {
      lines.push(
        `   - 半路附近可歇：${legRest.primary.name}（${legRest.primary.categoryLabel}，离路直线约 ${legRest.primary.straightLineMeters} 米，营业以现场为准）`,
      );
    }
    if (stopRest) {
      lines.push(
        `   - 附近可歇：${stopRest.primary.name}（${stopRest.primary.categoryLabel}，直线约 ${stopRest.primary.straightLineMeters} 米，营业以现场为准）`,
      );
    }
    if (toilet) {
      lines.push(`   - 附近无障碍厕所：直线约 ${toilet.straightLineMeters} 米`);
    }
  });

  lines.push("");
  if (returnMeters !== null) {
    lines.push(
      `返程提醒：终点距起点「${itinerary.start.name}」直线约 ${returnMeters} 米（本路线不含回程，返程请预留体力或打车）。`,
    );
  }
  lines.push(
    paceMultiplier > 1
      ? `注：步行距离与原始耗时来自高德路径规划，已按 ${paceMultiplier}× 慢速换算；休息点与厕所均为直线距离，开放与营业状态请以现场为准。`
      : "注：步行距离与时间来自高德路径规划；休息点与厕所均为直线距离，开放与营业状态请以现场为准。",
  );

  return lines.join("\n");
}

/**
 * 按「总览 + 逐站 + 结语」拆分成短句数组供 Web Speech API 依次朗读。
 * 分段播报可避免部分浏览器对单条超长 SpeechSynthesisUtterance 截断或静默卡住。
 */
export function buildElderSpeechSegments({
  itinerary,
  toilets = null,
  restSpots = null,
  paceMultiplier = DEFAULT_PACE_MULTIPLIER,
  limitMinutes = null,
  segmentLimitMeters = null,
}: ElderExportInput): string[] {
  const stops = itinerary.stops;
  const legs = itinerary.legs;
  const totalMin =
    itinerary.totalWalkMinutes + itinerary.totalStayMinutes + itinerary.bufferMinutes;
  const longest = legs.length ? Math.max(...legs.map((leg) => leg.distanceMeters)) : 0;
  const returnMeters = computeReturnStraightLineMeters(itinerary);

  const paceSpeech =
    paceMultiplier > 1 ? `，这是按${paceLabel(paceMultiplier)}步速换算的时间` : "";

  const introParts: string[] = [
    `给爸妈播报这次的散步路线。`,
    `从${itinerary.start.name}出发，一共去${stops.length}个地方，从头到尾走路${itinerary.totalWalkMeters}米，大约${itinerary.totalWalkMinutes}分钟${paceSpeech}。`,
    `算上停留和休息，全程大约${roundHours(totalMin)}小时。`,
  ];

  if (limitMinutes !== null) {
    introParts.push(
      itinerary.totalWalkMinutes > limitMinutes
        ? `注意，走路时间大约${itinerary.totalWalkMinutes}分钟，超过了说好的${minutesLabel(limitMinutes)}。`
        : `走路时间没有超过说好的${minutesLabel(limitMinutes)}。`,
    );
  }
  if (segmentLimitMeters !== null && longest > segmentLimitMeters) {
    introParts.push(`注意，有一段要连着走${longest}米，超过了说好的${segmentLimitMeters}米。`);
  }

  const segments: string[] = [introParts.join("")];

  stops.forEach((stop, index) => {
    const leg = legs[index];
    const toilet = findStopToilet(toilets, stop.name);
    const stopRest = findStopRest(restSpots, stop.flyaiId, stop.name);
    const legRest = findLegRest(restSpots, index);

    const parts: string[] = [`第${index + 1}站，${stop.name}。`];
    if (leg) {
      const fromSpeech = index === 0 ? "从集合点走过来" : "从上一站走过来";
      parts.push(`${fromSpeech}${leg.distanceMeters}米，大约${leg.durationMinutes}分钟。`);
    }
    if (legRest) {
      parts.push(
        `半路如果累了，附近可以去${legRest.primary.name}歇一下，离路直线约${legRest.primary.straightLineMeters}米。`,
      );
    }
    parts.push(`在这儿大约停留${stop.stayMinutes}分钟。`);
    if (stopRest) {
      parts.push(
        `附近有${stopRest.primary.name}可以坐着歇脚，直线约${stopRest.primary.straightLineMeters}米。`,
      );
    }
    if (toilet) {
      parts.push(`附近直线约${toilet.straightLineMeters}米有无障碍厕所。`);
    }
    segments.push(parts.join(""));
  });

  const returnSpeech =
    returnMeters !== null
      ? `终点距离出发点直线约${returnMeters}米，返程请预留体力或打车。`
      : "";
  segments.push(
    `${returnSpeech}播报完毕，休息点和商家营业情况请以现场为准，祝爸妈玩得舒心。`,
  );
  return segments;
}

export function formatElderSpeechText(input: ElderExportInput): string {
  return buildElderSpeechSegments(input).join("\n");
}
