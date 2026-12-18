# read-router

Khi Claude đọc một file văn bản lớn (mặc định từ khoảng 3.000 token) hoặc nhận kết quả lớn từ một connector MCP (từ khoảng 5.000 token), một model rẻ hơn (Haiku, hoặc Sonnet nếu chọn) đọc trước và viết ghi chú. Claude chỉ nhận ghi chú (mô tả, bản đồ theo số dòng, các mục chính, điểm cần lưu ý) cùng đường dẫn tới bản đầy đủ, nên đoạn văn bản dài không nằm trong ngữ cảnh và không bị gửi lại ở mỗi tin nhắn.

## Khi nào không can thiệp

- File nhỏ hơn ngưỡng, ảnh, PDF, notebook, file nhị phân, file trên khoảng 3,5 MB.
- Read có `limit` từ 400 dòng trở xuống (Claude cần chữ chính xác, ví dụ để Edit).
- Read có `allow_large: true` hoặc `pages`.
- Sub-agent (trừ khi bật `inSubagents`).
- Connector của app, trình duyệt, terminal, artifacts (Claude cần nguyên văn).
- Model phụ lỗi hoặc quá thời gian: đọc như bình thường.

Kết quả connector đầy đủ được lưu ở `~/.claude/claude-usage-optimizer/read-router/results/<session>/<tool_use_id>.txt` để Claude đọc theo đoạn; Claude đọc các file này không phải hỏi quyền (chỉ file nằm thật trong thư mục đó), và file cũ hơn 7 ngày được xóa khi phiên bắt đầu. Đọc lại một file chưa đổi thì dùng lại ghi chú cũ, không gọi Haiku lần nữa. Dòng rất dài (code nén, JSON một dòng) được chia thành mẩu đánh số `12.1`, `12.2`… để Haiku đọc đủ.

Mỗi lần chuyển giao ghi một dòng vào `~/.claude/claude-usage-optimizer/read-router/ledger/<session>.jsonl`, mỗi phiên một file (dành cho mod savings).

Connector của trình duyệt, Playwright, Figma, simulator, ảnh chụp màn hình, và kết quả có ảnh luôn đến Claude nguyên văn; thêm tên khác vào `skipConnectors` nếu cần.

## Lệnh

`/read-router` xem trạng thái và số token đã tiết kiệm; thêm `on`, `off`, `full` (kết quả lớn tiếp theo đi nguyên văn), `haiku`, `sonnet`, `reset`.

## Cài đặt (userConfig)

`helperModel`, `minTokens`, `minConnectorTokens`, `routeConnectors`, `skipConnectors`, `inSubagents`.

## Kiểm tra

```bash
claude plugin validate plugins/read-router
claude plugin test plugins/read-router
```
