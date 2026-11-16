# `raw_item_processing` 喚醒方式備忘

> Status: 待評估。本文記錄尚未採用的喚醒方案；目前實作以 PostgreSQL polling 處理工作。

追蹤：Kanboard XAUUSD Event Radar project `45`，task `4175`。

Migration `0001` 會在 `raw_items` insert 後發出 `raw_item_created` 通知，payload 是 raw item ID。Collector 同時寫入 `raw_item_processing`；`normalizer-classifier` 目前依 `poll_interval_seconds` 輪詢並以 `FOR UPDATE SKIP LOCKED` claim 工作，沒有使用 `LISTEN`。可靠工作狀態和重試資訊都在 processing table。

待討論的是是否值得讓 `LISTEN/NOTIFY` 只負責提前喚醒 polling worker，以降低待處理延遲。評估需涵蓋連線中斷後的補掃、通知與 processing row 的提交順序、多 worker 行為，以及相對於現有輪詢成本的實際收益。`NOTIFY` 不應取代 processing table 的可靠狀態。
