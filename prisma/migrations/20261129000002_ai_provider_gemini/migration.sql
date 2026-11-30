-- Menambah provider AI "GEMINI" (Google Gemini via endpoint OpenAI-compatible resmi Google).
-- Aditif: hanya menambah nilai enum di akhir daftar; baris yang sudah ada tidak berubah.
ALTER TABLE `ai_provider_configs` MODIFY `provider` ENUM('OPENAI', 'ANTHROPIC', 'OPENAI_COMPATIBLE', 'GEMINI') NOT NULL;
