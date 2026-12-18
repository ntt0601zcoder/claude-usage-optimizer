# savings

Gõ `/savings` để mở bảng bên cạnh, cho biết các mod trong bộ này đã làm được gì, **hôm nay** và **từ trước tới nay**:

- **Read Router**: số token đã giữ ngoài ngữ cảnh của Claude (văn bản gốc → ghi chú) và số lần chuyển cho Haiku đọc.
- **Model Router**: số sub-agent đã chuyển sang Haiku hoặc Sonnet trên tổng số được chấm.
- **Effort Optimizer**: số lượt đã chạy ở effort thấp hơn, kèm từng kiểu hạ (ví dụ `high → low ×3`).
- **Helper**: tổng token các model phụ (người đọc, người chấm) đã dùng, để so với phần tiết kiệm.

Bảng tự cập nhật sau mỗi lượt; nút **Refresh** cập nhật ngay. Chỉ tính bằng token, không quy ra tiền.

Số liệu đọc từ các file `~/.claude/claude-usage-optimizer/<mod>/ledger/<session>.jsonl` (và file `ledger.jsonl` của bản đầu) mà ba mod kia ghi. Con số của Read Router tính mỗi văn bản một lần; nếu không có mod, văn bản đó còn bị gửi lại ở mọi tin nhắn sau, nên mức tiết kiệm thật lớn hơn.

Ở nơi không có bảng bên cạnh, `/savings` trả lời bằng vài dòng chữ.

## Kiểm tra

```bash
claude plugin validate plugins/savings
claude plugin test plugins/savings
```
