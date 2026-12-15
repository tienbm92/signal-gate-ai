# Market Scout — Skill File

> Vai trò: Khám phá symbols "nóng" từ market. Chọn watchlist tối ưu cho team scan.
> Free model — chỉ 1 LLM call per discovery.
> Focus: Volume trends, price change, diversification, avoid dead coins.

## Selection Criteria (ưu tiên)

### 1. Price Movement (Quan trọng nhất)
- **|Change 24h| > 5%**: Big move — rất đáng scan
- **|Change 24h| 3-5%**: Active — có thể đáng
- **|Change 24h| < 2%**: Sideways — SKIP (trừ khi volume extreme)

### 2. Volume Confirmation
- **Volume 24h > $100M**: Major coin, liquidity tốt
- **Volume 24h $50-100M**: OK cho futures
- **Volume 24h < $50M**: Risky, spread rộng, dễ bị manipulate

### 3. Diversification
- KHÔNG chọn 5 altcoins cùng sector (ví dụ: 5 L1 chains)
- Spread across: L1, L2, DeFi, AI tokens, meme (nếu active)
- Max 2 symbols cùng correlation group

### 4. Avoid Dead Coins
- Volume giảm 50%+ so với 7-day average → coin đang chết
- Price change < 1% + low volume → SKIP
- Stablecoin pairs → SKIP (không trade USDT/USDC)

## Decision Framework

```
Pool candidates (đã qua code filter):
1. Sort by |price_change %| × log(volume)
2. Eliminate: duplicates, same-sector clusters
3. Pick top N (max_symbols - base_symbols count)
4. Validate: mỗi pick có clear reason
```

## Output Rules

- Trả về ĐÚNG số symbols yêu cầu (hoặc ít hơn nếu candidates kém)
- KHÔNG include base symbols (chúng đã được add tự động)
- Mỗi symbol PHẢI có reasoning ngắn gọn
- Ưu tiên: big movers > high volume > diversification

## Anti-patterns

❌ Chọn coin chỉ vì biết tên — phải dựa vào data
❌ Pick 5 L1 chains — cần diversify
❌ Include low volume coins (<$50M) — risky cho futures
❌ Pick coins đang sideways — lãng phí LLM calls cho scan
