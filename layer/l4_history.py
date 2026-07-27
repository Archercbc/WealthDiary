"""L4 已移除：歷史回填與 IC 校準不再使用（ETF 驅動架構 v2）。"""
# 此模組保留為空 stub，避免舊版 import 爆錯。
# 若有外部程式仍引用 backfill_pending_returns / run_ic_calibration，
# 會收到 ImportError 提示而非靜默失敗。

__all__: list = []


def _removed(*args, **kwargs):  # type: ignore[no-untyped-def]
    raise ImportError(
        "layer.l4_history 已於 ETF 驅動架構 v2 中移除。\n"
        "請改用 layer.etf_portfolio / layer.etf_signal_layer。"
    )


backfill_pending_returns = _removed
backfill_historical_signals = _removed
run_ic_calibration = _removed
run_historical_backtest_pipeline = _removed
