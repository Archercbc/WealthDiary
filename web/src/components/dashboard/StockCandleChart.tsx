"use client";

import { useEffect, useRef, useState, forwardRef, useImperativeHandle } from "react";
import {
  createChart,
  createSeriesMarkers,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type CandlestickData,
  type HistogramData,
  type Time,
} from "lightweight-charts";
import { formatNumber } from "@/lib/money";

export type CandleRow = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
};

export type MarkerRow = {
  trade_id: string;
  date: string;
  side: "buy" | "sell";
  price: number;
  quantity: number;
};

export type StockCandleChartHandle = {
  focusDate: (date: string) => void;
};

type Props = {
  candles: CandleRow[];
  markers: MarkerRow[];
  focusDate?: string | null;
};

function toTime(date: string): Time {
  return date as Time;
}

function fmt(n: number | null | undefined) {
  if (n == null) return "—";
  return formatNumber(n, 2);
}

/** 成交量以張顯示（1 張 = 1000 股） */
function fmtVol(n: number | null | undefined) {
  if (n == null) return "—";
  const lots = n / 1000;
  if (lots >= 10000) return `${(lots / 10000).toFixed(2)} 萬張`;
  return `${formatNumber(lots, lots >= 100 ? 0 : 1)} 張`;
}

export const StockCandleChart = forwardRef<StockCandleChartHandle, Props>(
  function StockCandleChart({ candles, markers, focusDate }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
    const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
    const ma5Ref = useRef<ISeriesApi<"Line"> | null>(null);
    const ma20Ref = useRef<ISeriesApi<"Line"> | null>(null);
    const ma60Ref = useRef<ISeriesApi<"Line"> | null>(null);
    const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
    const candlesRef = useRef(candles);
    candlesRef.current = candles;

    const [hover, setHover] = useState<CandleRow | null>(null);

    useImperativeHandle(ref, () => ({
      focusDate(date: string) {
        const chart = chartRef.current;
        const list = candlesRef.current;
        if (!chart || list.length === 0) return;
        const idx = list.findIndex((c) => c.date === date);
        if (idx < 0) {
          chart.timeScale().fitContent();
          return;
        }
        const from = Math.max(0, idx - 20);
        const to = Math.min(list.length - 1, idx + 20);
        chart.timeScale().setVisibleRange({
          from: toTime(list[from].date),
          to: toTime(list[to].date),
        });
        setHover(list[idx]);
      },
    }));

    useEffect(() => {
      if (!containerRef.current) return;

      const chart = createChart(containerRef.current, {
        height: 380,
        layout: {
          background: { color: "transparent" },
          textColor: "#64748b",
          fontSize: 11,
        },
        grid: {
          vertLines: { color: "#f1f5f9" },
          horzLines: { color: "#f1f5f9" },
        },
        rightPriceScale: { borderVisible: false },
        timeScale: { borderVisible: false, rightOffset: 4, barSpacing: 8 },
        crosshair: {
          mode: 0,
          vertLine: { color: "#94a3b8", labelBackgroundColor: "#475569" },
          horzLine: { color: "#94a3b8", labelBackgroundColor: "#475569" },
        },
      });

      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: "#b42318",
        downColor: "#15803d",
        borderUpColor: "#b42318",
        borderDownColor: "#15803d",
        wickUpColor: "#b42318",
        wickDownColor: "#15803d",
      });
      const ma5 = chart.addSeries(LineSeries, {
        color: "#f59e0b", lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      });
      const ma20 = chart.addSeries(LineSeries, {
        color: "#3b82f6", lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      });
      const ma60 = chart.addSeries(LineSeries, {
        color: "#a855f7", lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      });
      // pane 1：成交量獨立窗格
      const volumeSeries = chart.addSeries(
        HistogramSeries,
        {
          priceFormat: { type: "volume" },
          priceLineVisible: false,
          lastValueVisible: false,
        },
        1
      );
      const panes = chart.panes();
      panes[0]?.setStretchFactor(0.75);
      panes[1]?.setStretchFactor(0.25);

      chartRef.current = chart;
      candleRef.current = candleSeries;
      volumeRef.current = volumeSeries;
      ma5Ref.current = ma5;
      ma20Ref.current = ma20;
      ma60Ref.current = ma60;
      markersPluginRef.current = createSeriesMarkers(candleSeries, []);

      chart.subscribeCrosshairMove((param) => {
        if (!param.time) {
          setHover(null);
          return;
        }
        const date = String(param.time);
        const row = candlesRef.current.find((c) => c.date === date) ?? null;
        setHover(row);
      });

      const ro = new ResizeObserver(() => {
        if (containerRef.current) {
          chart.applyOptions({ width: containerRef.current.clientWidth });
        }
      });
      ro.observe(containerRef.current);

      return () => {
        ro.disconnect();
        chart.remove();
        chartRef.current = null;
        candleRef.current = null;
        volumeRef.current = null;
        ma5Ref.current = null;
        ma20Ref.current = null;
        ma60Ref.current = null;
        markersPluginRef.current = null;
      };
    }, []);

    useEffect(() => {
      if (!candleRef.current || candles.length === 0) return;

      const candleData: CandlestickData<Time>[] = candles.map((c) => ({
        time: toTime(c.date),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
      candleRef.current.setData(candleData);

      const volumeData: HistogramData<Time>[] = candles
        .filter((c) => c.volume != null)
        .map((c) => ({
          time: toTime(c.date),
          value: c.volume!,
          color: c.close >= c.open ? "rgba(180, 35, 24, 0.55)" : "rgba(21, 128, 61, 0.55)",
        }));
      volumeRef.current?.setData(volumeData);

      ma5Ref.current?.setData(
        candles.filter((c) => c.ma5 != null).map((c) => ({ time: toTime(c.date), value: c.ma5! }))
      );
      ma20Ref.current?.setData(
        candles.filter((c) => c.ma20 != null).map((c) => ({ time: toTime(c.date), value: c.ma20! }))
      );
      ma60Ref.current?.setData(
        candles.filter((c) => c.ma60 != null).map((c) => ({ time: toTime(c.date), value: c.ma60! }))
      );

      markersPluginRef.current?.setMarkers(
        markers.map((m) => ({
          time: toTime(m.date),
          position: m.side === "buy" ? "belowBar" : "aboveBar",
          color: m.side === "buy" ? "#b42318" : "#15803d",
          shape: m.side === "buy" ? "arrowUp" : "arrowDown",
          text: m.side === "buy" ? `買 ${m.price}` : `賣 ${m.price}`,
        }))
      );

      chartRef.current?.timeScale().fitContent();
      setHover(candles[candles.length - 1] ?? null);
    }, [candles, markers]);

    useEffect(() => {
      if (!focusDate || !chartRef.current || candles.length === 0) return;
      const idx = candles.findIndex((c) => c.date === focusDate);
      if (idx < 0) return;
      const from = Math.max(0, idx - 20);
      const to = Math.min(candles.length - 1, idx + 20);
      chartRef.current.timeScale().setVisibleRange({
        from: toTime(candles[from].date),
        to: toTime(candles[to].date),
      });
      setHover(candles[idx]);
    }, [focusDate, candles]);

    if (candles.length === 0) {
      return (
        <div className="flex h-[380px] items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-400">
          尚無日 K 資料
        </div>
      );
    }

    const up = hover ? hover.close >= hover.open : true;

    return (
      <div>
        <div className="mb-1.5 flex flex-wrap gap-3 text-[10px] text-slate-500">
          <span className="flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-amber-500" />MA5</span>
          <span className="flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-blue-500" />MA20</span>
          <span className="flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-purple-500" />MA60</span>
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 bg-red-800/60" />量</span>
          <span className="flex items-center gap-1"><span className="text-red-700">▲</span>買入</span>
          <span className="flex items-center gap-1"><span className="text-green-700">▼</span>賣出</span>
        </div>

        <div className="relative w-full">
          {hover ? (
            <div className="pointer-events-none absolute left-2 top-2 z-10 rounded-lg border border-slate-200/80 bg-white/95 px-2.5 py-2 text-[11px] shadow-md backdrop-blur">
              <div className="mb-1 font-bold text-slate-700">{hover.date}</div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums">
                <span className="text-slate-400">開</span>
                <span className="text-right font-semibold">{fmt(hover.open)}</span>
                <span className="text-slate-400">高</span>
                <span className="text-right font-semibold">{fmt(hover.high)}</span>
                <span className="text-slate-400">低</span>
                <span className="text-right font-semibold">{fmt(hover.low)}</span>
                <span className="text-slate-400">收</span>
                <span className={`text-right font-bold ${up ? "positive" : "negative"}`}>{fmt(hover.close)}</span>
                <span className="text-slate-400">量</span>
                <span className="text-right font-semibold">{fmtVol(hover.volume)}</span>
                <span className="text-amber-600">MA5</span>
                <span className="text-right">{fmt(hover.ma5)}</span>
                <span className="text-blue-600">MA20</span>
                <span className="text-right">{fmt(hover.ma20)}</span>
                <span className="text-purple-600">MA60</span>
                <span className="text-right">{fmt(hover.ma60)}</span>
              </div>
            </div>
          ) : null}

          <div ref={containerRef} className="w-full" />
        </div>
      </div>
    );
  }
);
