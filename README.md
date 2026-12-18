# claude-usage-optimizer

Bộ mod/plugin cho Claude Code để usage dùng được lâu hơn: tối ưu effort, chọn model, read router.

## Cấu trúc

| Thư mục | Ý tưởng |
|---|---|
| `plugins/read-router/` | File đọc vào hoặc kết quả connector lớn → model rẻ (Haiku) đọc trước, Claude chỉ nhận ghi chú + số dòng + đường dẫn |
| `plugins/model-router/` | Chấm độ khó việc của sub-agent → Haiku / Sonnet / giữ model chính |
| `plugins/effort-optimizer/` | Đề xuất mức effort theo từng prompt (việc cơ học → thấp, việc rủi ro → cao) |
| `plugins/savings/` | Bảng `/savings`: token đã tiết kiệm, hôm nay và từ trước tới nay |
| `docs/` | Ghi chú thiết kế, tài liệu tham khảo |

Xem `docs/REFERENCES.md` để biết các nguồn tham khảo.
