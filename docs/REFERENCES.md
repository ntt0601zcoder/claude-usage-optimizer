# Tham khảo

## usage-mods (local, ~/Downloads/usage-mods, MIT)
Marketplace gồm 5 plugin dạng mod (hooks module `register.tsx`):
- `read-router`: ngưỡng ~2.000 token cho file, ~16.000 ký tự cho kết quả connector; Read có range < 100 dòng giữ nguyên để Edit vẫn chạy; chia chunk 120k ký tự, tối đa 8 chunk; bỏ qua tool của app/browser/mod khác.
- `subagent-router`: model "judge" (Sonnet mặc định, Haiku rẻ hơn ~20 lần) chọn fast/balanced/deep; ngưỡng tự tin để nâng (0.3) và hạ (0.6); timeout 8s thì để nguyên.
- `effort-optimizer`: Haiku đọc prompt + câu trả lời trước → hộp thoại Switch/Keep, chạy `/effort` thật.
- `mods`: bảng bật/tắt mod qua `claude plugin enable/disable`.
- `savings`: đọc log `~/.claude/usage-mods/savings.jsonl`.

## Plugin trong Anthropic Directory (cộng đồng, chỉ có mô tả)
- **Frugal**: router gửi mỗi sub-task tới cách chạy rẻ nhất có thể thành công, chỉ nâng cấp khi thất bại đã được kiểm chứng. Có agent builder/extractor/mechanic/sage/scout và hook UserPromptSubmit, PreToolUse, SubagentStop.
- **Effort Optimizer**: skill chỉnh effort theo mức rủi ro thật: nhanh với bước cơ học, đảo ngược được; chậm và kiểm chứng với auth, bảo mật, production.
- **Wave Planning**: skill `model-routing` cho subagent chạy song song theo wave.
- **token-usage**: phân bổ token theo command/skill/agent/model, có MCP server và hook Stop/SubagentStop.
