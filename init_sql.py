    import pandas as pd
    import requests
    from sqlalchemy import create_engine

    # --- 設定區 ---
    # 格式: mysql+pymysql://帳號:密碼@localhost:3306/trend_master
    DB_URL = "mysql+pymysql://root:123456@localhost:3306/trend_master"
    engine = create_engine(DB_URL)

    def fetch_tw_stock_list():
        print("正在從證交所獲取最新名單...")
        url = "https://isin.twse.com.tw/isin/C_public.jsp?strMode=2"
        res = requests.get(url)
        df = pd.read_html(res.text)[0]
        
        # 整理資料
        df.columns = df.iloc[0]
        df = df.iloc[2:]
        df['代號'] = df['有價證券代號及名稱'].str.split('　').str[0]
        df['名稱'] = df['有價證券代號及名稱'].str.split('　').str[1]
        
        # 只要 4 位數的普通股
        df = df[df['代號'].str.len() == 4]
        
        # 格式化為資料庫格式
        stock_list = df[['代號', '名稱', '產業別']].copy()
        stock_list.columns = ['ticker', 'name', 'industry']
        stock_list['ticker'] = stock_list['ticker'] + ".TW"
        
        return stock_list

    try:
        final_list = fetch_tw_stock_list()
        final_list.to_sql('stock_info', con=engine, if_exists='replace', index=False)
        print(f"✅ 成功匯入 {len(final_list)} 檔股票名單至 MySQL！")
    except Exception as e:
        print(f"❌ 匯入失敗: {e}")