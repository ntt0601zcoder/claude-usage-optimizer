# model-router

Trước khi một sub-agent khởi động, một model chấm việc rẻ (Haiku mặc định, hoặc Sonnet) đọc nhiệm vụ của nó và xếp vào một trong ba mức:

| Mức | Ví dụ | Chạy bằng |
|---|---|---|
| `fast` | tìm file, grep, đọc rồi báo lại, tóm tắt trang web, tra cứu | Haiku |
| `balanced` | làm thay đổi đã rõ yêu cầu, viết test, sửa lỗi đã biết nguyên nhân | Sonnet |
| `deep` | thiết kế, gỡ lỗi chưa rõ nguyên nhân, bảo mật, refactor lớn | giữ model chính |

Model chính của cuộc chat không bao giờ bị đổi, và một việc không bao giờ bị chuyển sang model đắt hơn model chính.

## Khi nào không can thiệp

- Lệnh gọi sub-agent đã ghi rõ `model` (Claude hoặc bạn đã chọn).
- Fork, teammate, agent do workflow khởi động.
- Loại agent không nằm trong `agentTypes` (mặc định chỉ `general-purpose` và `claude`; các loại như Explore thường đã có model riêng).
- Model chính đã là Haiku.
- Model chấm việc không chắc (dưới `minConfidence`), bị lỗi hoặc quá `timeoutMs`.

Mỗi quyết định ghi một dòng vào `~/.claude/claude-usage-optimizer/model-router/ledger/<session>.jsonl`, mỗi phiên một file (dành cho mod savings).

## Lệnh

`/model-router` xem trạng thái, số việc đã chuyển và 5 quyết định gần nhất; thêm `on`, `off`, `haiku`, `sonnet` (đổi model chấm việc), `reset`.

## Cài đặt (userConfig)

`judgeModel`, `minConfidence`, `agentTypes`, `timeoutMs`.

## Kiểm tra

```bash
claude plugin validate plugins/model-router
claude plugin test plugins/model-router
```
