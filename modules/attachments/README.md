# @erp/attachments — Attachments

Files on any record (entity + id), stored in the database by default or in your own storage through the Storage port.

## Use it

```ts
const files = createAttachments({ db, maxBytes: 3 * 1024 * 1024 });
await files.attach(ctx, { entity: "expense", entityId: id, fileName: "bill.pdf", data: base64 });
```

Mount `attachmentRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET attachments?entity=&entityId=
- POST attachments
- GET attachments/:id, attachments/:id/download
- DELETE attachments/:id

## Rules

- The bytes are sniffed: a file must really be the JPG, PNG, WebP, PDF, XLSX, DOCX, CSV or text its name says.
- Downloads send nosniff and a locked-down CSP; only images and PDFs open inline.
- The same file (by SHA-256) can't be attached twice to one record; 20 files per record.
