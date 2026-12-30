"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buildElderSpeechSegments, formatElderShareText } from "@/lib/elder-export";
import { AuxiliaryLookupNotices } from "@/components/AuxiliaryLookupNotices";
import { amapWalkNavUrl } from "@/lib/geo";
import { computeReturnStraightLineMeters } from "@/lib/route-progress";
import type { RestSpotLookup, ToiletLookup, VerifiedItinerary } from "@/lib/types";
import {
  DEFAULT_PACE_MULTIPLIER,
  minutesLabel,
  paceLabel,
  type PaceMultiplier,
} from "@/lib/walk-minutes";

/**
 * 给爸妈看的大字版。
 *
 * 这不是把字号调大，而是换一套信息结构：只留「去哪几个地方、走多久、哪能歇」，
 * 数值全部由服务端算好后传进来；这里不做任何判断，也不写「应该没问题」这种话。
 *
 * 刻意去掉的东西：技术证明、来源标签、差异表、正负号、按钮堆叠。
 * 刻意保留的东西：每一段多长（可核对）、总长、有没有超、厕所在哪、免责口径。
 */

const MIN_FONT_SCALE = 1;
const MAX_FONT_SCALE = 1.8;

export function ElderView({
  open,
  onClose,
  itinerary,
  toilets,
  restSpots,
  paceMultiplier = DEFAULT_PACE_MULTIPLIER,
  limitMinutes,
  segmentLimitMeters = null,
}: {
  open: boolean;
  onClose: () => void;
  itinerary: VerifiedItinerary | null;
  toilets?: ToiletLookup | null;
  restSpots?: RestSpotLookup | null;
  paceMultiplier?: PaceMultiplier;
  /** 说好的「全程步行最多多少分钟」；没答或答了「不确定」都传 null，此时不显示这一行 */
  limitMinutes: number | null;
  /** 单段上限目前不对用户露出；保留这个入口，打开单段条件时原样可用 */
  segmentLimitMeters?: number | null;
}) {
  const [scale, setScale] = useState(1.25);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  const [speaking, setSpeaking] = useState(false);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const speechRunIdRef = useRef(0);

  const handleClose = useCallback(() => {
    speechRunIdRef.current += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setSpeaking(false);
    setSpeechNotice(null);
    setCopyState("idle");
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, handleClose]);

  useEffect(() => {
    return () => {
      speechRunIdRef.current += 1;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  if (!open) return null;

  const stops = itinerary?.stops ?? [];
  const legs = itinerary?.legs ?? [];
  const totalMin = itinerary ? itinerary.totalMinutes : 0;
  const longest = legs.length ? Math.max(...legs.map((leg) => leg.distanceMeters)) : 0;
  const overLimit = limitMinutes !== null && itinerary !== null && itinerary.totalMinutes > limitMinutes;
  const overSegment = segmentLimitMeters !== null && longest > segmentLimitMeters;

  const px = (base: number) => `${Math.round(base * scale)}px`;

  const shareText = itinerary
    ? formatElderShareText({
        itinerary,
        toilets,
        restSpots,
        paceMultiplier,
        limitMinutes,
        segmentLimitMeters,
      })
    : "";

  async function handleCopy() {
    if (!itinerary || !shareText) return;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareText);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const area = document.createElement("textarea");
        area.value = shareText;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        ok = false;
      }
    }
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    if (ok) {
      setCopyState("copied");
      copyTimerRef.current = window.setTimeout(() => {
        setCopyState("idle");
        copyTimerRef.current = null;
      }, 2600);
    } else {
      setCopyState("manual");
    }
  }

  function handleToggleSpeech() {
    if (!itinerary) return;
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      setSpeechNotice("当前浏览器不支持语音朗读，可先点「复制给爸妈」发到微信。");
      return;
    }
    const synth = window.speechSynthesis;
    if (speaking) {
      speechRunIdRef.current += 1;
      synth.cancel();
      setSpeaking(false);
      setSpeechNotice(null);
      return;
    }

    const segments = buildElderSpeechSegments({
      itinerary,
      toilets,
      restSpots,
      paceMultiplier,
      limitMinutes,
      segmentLimitMeters,
    });
    const runId = ++speechRunIdRef.current;
    synth.cancel();
    setSpeechNotice(null);
    setSpeaking(true);

    const voices = synth.getVoices ? synth.getVoices() : [];
    const zhVoice =
      voices.find((voice) => voice.lang.toLowerCase() === "zh-cn") ??
      voices.find((voice) => voice.lang.toLowerCase().startsWith("zh")) ??
      null;

    segments.forEach((segment, idx) => {
      const utter = new SpeechSynthesisUtterance(segment);
      utter.lang = "zh-CN";
      utter.rate = 0.9;
      utter.pitch = 1;
      if (zhVoice) utter.voice = zhVoice;
      if (idx === segments.length - 1) {
        utter.onend = () => {
          if (speechRunIdRef.current === runId) setSpeaking(false);
        };
      }
      utter.onerror = (event) => {
        if (event.error === "canceled" || event.error === "interrupted") return;
        if (speechRunIdRef.current === runId) {
          setSpeaking(false);
          setSpeechNotice("语音朗读未能启动（设备可能未开启系统语音），可先复制文字发给爸妈。");
        }
      };
      synth.speak(utter);
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white" role="dialog" aria-modal="true" aria-label="给爸妈看的行程">
      {/* 顶部：只有字号调节与退出，避免误触 */}
      {/* 窄屏上字号放大后放不下时整组按钮换到下一行，不能把「字小」拆成一字一行 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-3 py-3 sm:px-4">
        <span className="whitespace-nowrap font-semibold text-ink-900" style={{ fontSize: px(20) }}>这次怎么走</span>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-label="缩小字号"
            onClick={() => setScale((s) => Math.max(MIN_FONT_SCALE, Number((s - 0.15).toFixed(2))))}
            className="whitespace-nowrap rounded-xl border-2 border-line px-3 py-2 font-semibold text-ink-700 sm:px-4"
            style={{ fontSize: px(16) }}
          >
            字小
          </button>
          <button
            type="button"
            aria-label="放大字号"
            onClick={() => setScale((s) => Math.min(MAX_FONT_SCALE, Number((s + 0.15).toFixed(2))))}
            className="whitespace-nowrap rounded-xl border-2 border-line px-3 py-2 font-semibold text-ink-700 sm:px-4"
            style={{ fontSize: px(16) }}
          >
            字大
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="whitespace-nowrap rounded-xl bg-ink-900 px-3 py-2 font-semibold text-white sm:px-4"
            style={{ fontSize: px(16) }}
          >
            退出
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {!itinerary || !stops.length ? (
          <p className="font-medium text-ink-700" style={{ fontSize: px(22), lineHeight: 1.7 }}>
            还没有排好的路线。先请孩子在外面生成一条。
          </p>
        ) : (
          <>
            {/* 一句话总览：最想让人一眼看到的就这三行 */}
            <div className="space-y-3">
              <p className="font-semibold text-ink-900" style={{ fontSize: px(24), lineHeight: 1.6 }}>
                一共去 {stops.length} 个地方
              </p>
              <p className="text-ink-800" style={{ fontSize: px(22), lineHeight: 1.7 }}>
                从头到尾走路 <strong>{itinerary.totalWalkMeters}</strong> 米，
                大约 <strong>{itinerary.totalWalkMinutes}</strong> 分钟
                {paceMultiplier > 1 ? `（按${paceLabel(paceMultiplier)}步速 ${paceMultiplier}× 算）` : ""}。
              </p>
              <p className="text-ink-800" style={{ fontSize: px(22), lineHeight: 1.7 }}>
                中间坐下休息的时间算在里面，全程大约 <strong>{Math.round(totalMin / 60 * 10) / 10}</strong> 小时。
              </p>

              {limitMinutes !== null && (
                <p
                  className={`rounded-2xl px-4 py-3 font-semibold ${overLimit ? "bg-red-50 text-red-700" : "bg-green-50 text-green-800"}`}
                  style={{ fontSize: px(22), lineHeight: 1.6 }}
                >
                  {overLimit
                    ? `注意：整趟（含逛和休息）大约 ${itinerary.totalMinutes} 分钟（其中纯步行 ${itinerary.totalWalkMinutes} 分钟），超过了说好的 ${minutesLabel(limitMinutes)}。`
                    : `整趟（含逛和休息）大约 ${itinerary.totalMinutes} 分钟，没有超过说好的 ${minutesLabel(limitMinutes)}。`}
                </p>
              )}
              {segmentLimitMeters !== null && (
                <p
                  className={`rounded-2xl px-4 py-3 font-semibold ${overSegment ? "bg-red-50 text-red-700" : "bg-green-50 text-green-800"}`}
                  style={{ fontSize: px(22), lineHeight: 1.6 }}
                >
                  {overSegment
                    ? `注意：有一段要连着走 ${longest} 米，超过了说好的 ${segmentLimitMeters} 米。`
                    : `最长的一段连着走 ${longest} 米，没有超过说好的 ${segmentLimitMeters} 米。`}
                </p>
              )}

              {/* 零成本大字快捷操作：一键复制发微信群 + 中文语音朗读 */}
              <div className="flex flex-wrap gap-3 pt-2">
                <button
                  type="button"
                  data-testid="elder-copy-btn"
                  onClick={handleCopy}
                  className={`rounded-2xl px-5 py-3 font-semibold transition ${
                    copyState === "copied"
                      ? "bg-emerald-700 text-white"
                      : "bg-brand-700 text-white hover:bg-brand-800"
                  }`}
                  style={{ fontSize: px(19) }}
                >
                  {copyState === "copied" ? "已复制，去微信粘贴 ✓" : "复制给爸妈"}
                </button>
                <button
                  type="button"
                  data-testid="elder-speak-btn"
                  aria-pressed={speaking}
                  onClick={handleToggleSpeech}
                  className={`rounded-2xl border-2 px-5 py-3 font-semibold transition ${
                    speaking
                      ? "border-amber-600 bg-amber-50 text-amber-900"
                      : "border-brand-700 bg-white text-brand-700 hover:bg-brand-50"
                  }`}
                  style={{ fontSize: px(19) }}
                >
                  {speaking ? "停止朗读" : "朗读路线"}
                </button>
              </div>

              {speechNotice && (
                <p
                  className="rounded-xl bg-amber-50 px-3.5 py-2 text-amber-900"
                  style={{ fontSize: px(17), lineHeight: 1.6 }}
                >
                  {speechNotice}
                </p>
              )}

              {copyState === "manual" && (
                <div className="rounded-2xl border-2 border-line bg-paper p-3">
                  <p className="font-medium text-ink-700" style={{ fontSize: px(17), lineHeight: 1.5 }}>
                    当前浏览器限制了自动复制，可长按下方文字全选复制到微信：
                  </p>
                  <textarea
                    readOnly
                    value={shareText}
                    rows={6}
                    onFocus={(e) => e.currentTarget.select()}
                    className="mt-2 w-full rounded-xl border border-line bg-white p-2.5 text-ink-800"
                    style={{ fontSize: px(16), lineHeight: 1.5 }}
                  />
                </div>
              )}
            </div>

            <AuxiliaryLookupNotices toilets={toilets} restSpots={restSpots} large />

            {/* 逐站：地名 + 到下一站多远 + 厕所在哪 + 哪能歇 + 一键高德步行导航 */}
            <ol className="mt-6 space-y-5">
              {stops.map((stop, index) => {
                const leg = legs[index];
                const toilet = toilets?.nearest?.find((item) => item.anchorName === stop.name);
                const stopRest = restSpots?.byStop?.find((item) => item.stopId === stop.flyaiId || item.stopName === stop.name);
                const legRest = restSpots?.byLeg?.find((item) => item.legIndex === index);
                return (
                  <li key={`${stop.flyaiId}-${index}`} className="rounded-2xl border-2 border-line px-4 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-ink-900" style={{ fontSize: px(26), lineHeight: 1.5 }}>
                        {index + 1}. {stop.name}
                      </p>
                      <a
                        href={amapWalkNavUrl({ name: stop.name, position: stop.position })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex shrink-0 items-center rounded-xl bg-brand-700 px-3.5 py-2 font-semibold text-white"
                        style={{ fontSize: px(17) }}
                      >
                        高德导航 ↗
                      </a>
                    </div>
                    <p className="mt-1 text-ink-600" style={{ fontSize: px(18), lineHeight: 1.6 }}>
                      在这儿待大约 {stop.stayMinutes} 分钟
                    </p>
                    {leg && (
                      <p className="mt-2 text-ink-800" style={{ fontSize: px(21), lineHeight: 1.6 }}>
                        走过来 <strong>{leg.distanceMeters}</strong> 米，约 <strong>{leg.durationMinutes}</strong> 分钟
                      </p>
                    )}
                    {legRest && (
                      <p className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-emerald-900" style={{ fontSize: px(20), lineHeight: 1.6 }}>
                        半路附近可歇：<strong>{legRest.primary.name}</strong>（{legRest.primary.categoryLabel}，离路直线约 {legRest.primary.straightLineMeters} 米，营业以现场为准）{" "}
                        <a
                          href={amapWalkNavUrl({ name: legRest.primary.name, position: legRest.primary.position })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-emerald-700 underline underline-offset-4"
                        >
                          导航去歇脚 ↗
                        </a>
                      </p>
                    )}
                    {stopRest && (
                      <p className="mt-2 text-emerald-900" style={{ fontSize: px(20), lineHeight: 1.6 }}>
                        附近可歇：<strong>{stopRest.primary.name}</strong>（{stopRest.primary.categoryLabel}，直线约 {stopRest.primary.straightLineMeters} 米）{" "}
                        <a
                          href={amapWalkNavUrl({ name: stopRest.primary.name, position: stopRest.primary.position })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-emerald-700 underline underline-offset-4"
                        >
                          导航 ↗
                        </a>
                      </p>
                    )}
                    {toilet && (
                      <p className="mt-2 text-ink-700" style={{ fontSize: px(20), lineHeight: 1.6 }}>
                        附近有无障碍厕所：直线 {toilet.straightLineMeters} 米
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>

            {(() => {
              const returnMeters = computeReturnStraightLineMeters(itinerary);
              if (returnMeters === null) return null;
              return (
                <div
                  className="mt-5 rounded-2xl border-2 border-amber-200 bg-amber-50/70 px-4 py-4 text-amber-950"
                  style={{ fontSize: px(20), lineHeight: 1.6 }}
                >
                  <p>
                    终点距出发点「<strong>{itinerary.start.name}</strong>」直线约{" "}
                    <strong>{returnMeters}</strong> 米（本路线不含回程，返程请预留体力或打车）。
                  </p>
                  <a
                    href={amapWalkNavUrl({
                      name: itinerary.start.name,
                      position: itinerary.start.position,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center font-semibold text-brand-700 underline underline-offset-4"
                    style={{ fontSize: px(18) }}
                  >
                    高德导航回出发点 ↗
                  </a>
                </div>
              );
            })()}
          </>
        )}
      </div>
    </div>
  );
}
