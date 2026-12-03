-- Migrasi kolom content: text[] → text (HTML string).
-- Data lama: tiap elemen array menjadi paragraf <p>.
--
-- Idempoten (dijalankan ulang oleh pipeline deploy): konversi hanya dilakukan
-- bila kolom masih bertipe array. Pada DB yang sudah `text`, blok ini no-op
-- sehingga deploy berikutnya tidak gagal karena "function array_to_string(text,
-- unknown) does not exist".

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
     WHERE c.relname = 'content'
       AND a.attname = 'content'
       AND NOT a.attisdropped
       AND a.atttypid <> 'text'::regtype
  ) THEN
    ALTER TABLE content ALTER COLUMN content TYPE text
      USING CASE
        WHEN content = '{}' THEN ''
        ELSE '<p>' || array_to_string(content, '</p><p>') || '</p>'
      END;
  END IF;
END $$;

ALTER TABLE content ALTER COLUMN content SET DEFAULT '';
