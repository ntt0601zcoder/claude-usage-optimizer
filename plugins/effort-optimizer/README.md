# effort-optimizer

Mỗi khi bạn gửi tin nhắn, một model chấm việc rẻ (Haiku mặc định) đọc tin nhắn đó, kèm câu trả lời gần nhất của Claude để hiểu những câu ngắn như "ok", "làm đi". Nó chọn mức effort mà lượt này cần:

| Mức | Ví dụ |
|---|---|
| `low` | cảm ơn, có/không, hỏi nhanh, đồng ý một bước dễ, sửa một dòng, chạy lệnh có sẵn |
| `medium` | việc thường ngày đã rõ yêu cầu: tính năng nhỏ, sửa lỗi đơn giản, giải thích code |
| `high` | làm nhiều bước, gỡ lỗi chưa rõ nguyên nhân, review, lập kế hoạch nhiều file |
| `xhigh` | kiến trúc, lỗi tinh vi về đồng thời hay bảo mật, thuật toán khó |
| `max` | suy luận khó nhất, khi sai thì tốn kém và khó phát hiện |

Mọi lần gọi model trong lượt đó chạy ở mức đã chọn. **Cài đặt effort của bạn không bị đổi**: mức mới chỉ áp cho lượt này, lượt sau được chấm lại.

Mặc định mod chỉ **hạ** effort, nên chỉ có thể tiết kiệm. Bật `allowRaise` thì việc khó có thể chạy cao hơn mức của bạn (tốn hơn).

## Khi nào không can thiệp

- Tin nhắn không do bạn gõ (thông báo, tin từ phiên khác, plugin), lệnh slash.
- Tin bạn gõ chen vào lượt đang chạy không được chấm riêng; phần còn lại của lượt đó quay về mức effort của bạn.
- Sub-agent (đã có model-router lo).
- Model không có effort, hoặc effort đang đặt bằng số.
- Model chấm việc không chắc (dưới `minConfidence`), lỗi, hoặc trả lời chậm quá `maxWaitMs` (mặc định 3 giây). Việc chấm chạy song song ngay khi bạn gửi, nên thường không làm chậm lượt.

Mỗi lượt được chấm ghi một dòng vào `~/.claude/claude-usage-optimizer/effort-optimizer/ledger/<session>.jsonl`, mỗi phiên một file (dành cho mod savings).

## Lệnh

`/effort-optimizer` xem trạng thái và 5 lượt gần nhất; thêm `auto` (mặc định, áp dụng), `suggest` (chỉ hiện gợi ý ở dòng trạng thái), `off`, `haiku`, `sonnet` (đổi model chấm việc), `reset`.

## Cài đặt (userConfig)

`judgeModel`, `minLevel` (mức thấp nhất được chọn), `allowRaise`, `minConfidence`, `maxWaitMs`.

## Kiểm tra

```bash
claude plugin validate plugins/effort-optimizer
claude plugin test plugins/effort-optimizer
```
