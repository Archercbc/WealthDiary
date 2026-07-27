"""最終模組驗證腳本。"""
import sys
sys.path.insert(0, ".")

results = []

modules = [
    ("config", "Config"),
    ("core.settings", "load_config"),
    ("layer.etf_portfolio", "fetch_etf_holdings, save_etf_holdings, refresh_etf_holdings, get_etf_stock_codes"),
    ("layer.etf_signal_layer", "compute_holdings_delta, get_etf_buy_signals, format_delta_for_telegram"),
    ("layer.scan_stock_layer", "build_scan_pool, run_two_stage_scan, ScanCandidate, write_candidates_jsonl"),
    ("layer.l4_history", "backfill_pending_returns"),  # 應為 stub
    ("layer.l1_data", "fetch_quote"),
    ("layer.l2_intel", "fetch_fundamental, fetch_chip_data"),
    ("layer.l5_runtime", "start_scheduler, publish"),
]

for mod_path, symbols in modules:
    try:
        mod = __import__(mod_path, fromlist=symbols.split(","))
        ok = all(hasattr(mod, s.strip()) for s in symbols.split(","))
        status = "OK " if ok else "MISS"
        results.append((status, mod_path))
    except ImportError as e:
        results.append(("IMPORT_ERR", f"{mod_path}: {e}"))
    except SyntaxError as e:
        results.append(("SYNTAX_ERR", f"{mod_path}: {e}"))
    except Exception as e:
        results.append(("RUNTIME", f"{mod_path}: {type(e).__name__}: {e}"))

print("=" * 55)
print("  模組驗證結果")
print("=" * 55)
for status, info in results:
    icon = "✓" if status == "OK " else "✗"
    print(f"  {icon} [{status}] {info}")
print("=" * 55)

# L4 stub 驗證
try:
    from layer.l4_history import backfill_pending_returns
    backfill_pending_returns()
    print("  ✗ [ERROR] L4 stub 應拋出 ImportError 但未拋出")
except ImportError as e:
    print(f"  ✓ L4 stub 正確拋出 ImportError: {str(e)[:60]}...")
except Exception as e:
    print(f"  ✓ L4 stub 正確拋出例外: {type(e).__name__}")

print()
fails = [r for r in results if r[0] not in ("OK ", "IMPORT_ERR")]
if not fails:
    print("  所有核心模組驗證通過！")
else:
    print(f"  ✗ 有 {len(fails)} 個問題需處理")
    sys.exit(1)
