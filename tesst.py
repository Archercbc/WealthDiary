import yfinance as yf
import pandas as pd
import ollama  # 確保已安裝

# 測試名單
stock_list = ["2330.TW", "2382.TW", "2317.TW", "2454.TW", "2338.TW"]

def get_ai_analysis(ticker, name, price, rsi, status):
    # 針對 Gemma 4 加入 <|think|> 標籤觸發深度推理
    prompt = f"""<|think|>
    你是一位專業的台股分析師。
    標的：{name} ({ticker})
    現價：{price}，RSI：{rsi}
    目前技術狀態：{status}
    
    請分析該股是否具備「量價齊揚」或「超跌反彈」特徵，並給出具體的投資建議。
    請用繁體中文回答，結果請精簡在 150 字內。
    """
    
    response = ollama.generate(model='gemma4:26b', prompt=prompt)
    return response['response']

def get_indicators(df):
    """計算指標邏輯"""
    close_prices = df['Close'].squeeze()
    df['MA5'] = close_prices.rolling(window=5).mean()
    df['MA20'] = close_prices.rolling(window=20).mean()
    delta = close_prices.diff()
    gain = (delta.where(delta > 0, 0)).rolling(window=14).mean()
    loss = (-delta.where(delta < 0, 0)).rolling(window=14).mean()
    df['RSI'] = 100 - (100 / (1 + (gain / loss)))
    # MACD
    exp1 = close_prices.ewm(span=12, adjust=False).mean()
    exp2 = close_prices.ewm(span=26, adjust=False).mean()
    df['Hist'] = (exp1 - exp2) - (exp1 - exp2).ewm(span=9, adjust=False).mean()
    return df

print("🚀 啟動 TrendMaster AI 掃描儀...")
results = []

for ticker in stock_list:
    try:
        # 1. 抓取數據 (包含名稱)
        tk = yf.Ticker(ticker)
        # 獲取公司簡稱，若抓不到則顯示代號
        stock_name = tk.info.get('shortName', ticker)
        
        data = yf.download(ticker, period="8mo", progress=False)
        if isinstance(data.columns, pd.MultiIndex):
            data.columns = data.columns.get_level_values(0)
        
        df = get_indicators(data.sort_index())
        latest = df.iloc[-1]
        prev = df.iloc[-2]
        
        price_val = float(latest['Close'])
        rsi_val = float(latest['RSI'])
        
        # 2. 選股邏輯
        is_bull = price_val > float(latest['MA5']) > float(latest['MA20'])
        macd_cross = float(prev['Hist']) < 0 and float(latest['Hist']) > 0
        
        if is_bull or macd_cross:
            status_text = "📈 多頭排列" if is_bull else "🔥 MACD轉紅"
            print(f"✅ 發現標的: {stock_name}，正在進行 AI 深度分析...")
            
            # 3. 呼叫 Gemma 4
            ai_comment = get_ai_analysis(ticker, stock_name, price_val, round(rsi_val, 1), status_text)
            
            results.append({
                "名稱": stock_name,
                "現價": round(price_val, 1),
                "RSI": round(rsi_val, 1),
                "AI 分析": ai_comment.strip()
            })
            
    except Exception as e:
        print(f"⚠️ {ticker} 錯誤: {e}")

# 3. 輸出結果
if results:
    pd.set_option('display.max_colwidth', None)
    report_df = pd.DataFrame(results)
    print("\n" + "="*50)
    print("📋 今日 AI 投資戰報")
    print("="*50)
    for i, row in report_df.iterrows():
        print(f"\n🔹 {row['名稱']} (現價: {row['現價']})")
        print(f"   RSI: {row['RSI']}")
        print(f"   🤖 AI 評語: {row['AI 分析']}")
else:
    print("\n今日無符合條件標的。")