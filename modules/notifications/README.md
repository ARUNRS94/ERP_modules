# @erp/notifications — Notifications

In-app messages to people, with optional channels (email, WhatsApp) you plug in, and each person's choices per kind of message.

## Use it

```ts
const notes = createNotifications({ db, channels: { email: { send: async (to, n) => mailer.send(to, n.title, n.body) } } });
await notes.send(ctx, { to: ["asha@acme.in"], kind: "approval", title: "PO-0012 needs your approval", link: "/purchasing/12" });
```

Mount `notificationRoutes(service)` in your handler and add `manifest` to your migrations (it depends on [core](../core)).

## Routes

- GET notifications (my inbox, unread first)
- POST notifications (notifications.send)
- POST notifications/read-all, notifications/:id/read
- GET/PUT notifications/preferences

## Rules

- Links must start with / so a message can't send people off-site.
- A failed channel is noted on the message; the in-app copy still shows.
- Kinds listed in `required` can't be switched off.
