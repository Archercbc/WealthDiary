-- 光罩 2338：Notion 買入標題是 2026/03/11，匯入時買入被寫成 3/19、賣出寫成 3/11。
-- 兩個 UPDATE 條件都用舊值，可一次對調，重複執行不會再改。
update trades t
set trade_date = case
  when t.side = 'buy' then date '2026-03-11'
  when t.side = 'sell' then date '2026-03-19'
  else t.trade_date
end
from securities s
where t.security_id = s.id
  and s.symbol = '2338'
  and (
    (t.side = 'buy' and t.trade_date = date '2026-03-19')
    or (t.side = 'sell' and t.trade_date = date '2026-03-11')
  );
