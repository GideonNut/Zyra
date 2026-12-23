# Zyra design system v1.1

The gallery is a separate React entry point. Open design.html or run `bash taste/system/build.sh /tmp/zyra-design.html` from the Zyra repository root. The builder uses the esbuild version in the current pnpm dependency tree. Update that path if the lockfile changes. The gallery has no API, persistence or payment integration. It loads Satoshi from Fontshare and Geist from jsDelivr. Use the supplied screenshots when reviewing offline.

## Adoption

Import the CSS once in the intended layout. Only wrap screens being migrated. The gallery stylesheet belongs exclusively to the preview. Existing merchant data, authorization and payment handling stay with the application.

```tsx
import "@/design-system/fonts.css"
import "@/design-system/system.css"
import { Surface, Card, Badge, Button } from "@/design-system"

export function Receipt({onView}: {onView: () => void}) {
  return <Surface theme="light">
    <Card strip="Today">
      <div className="zy-flow">
        <h2>Payment received</h2>
        <Badge status="Paid" />
        <Button variant="primary" onClick={onView}>View receipt</Button>
      </div>
    </Card>
  </Surface>
}
```

## Foundations

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| --ground | #FAFBFD | #141415 | Workspace |
| --surface | #FFFFFF | #202023 | Cards, forms and overlays |
| --ink | #151518 | #FAFAFA | Headings and amounts |
| --muted | #606066 | #BDBDC5 | Secondary text |
| --accent | #233FFF | #A8B4FF | Selection and focus |
| --lime | #D8F545 | #D8F545 | Decorative highlights only |

### Typography and mobile layout

Use the rem tokens in `system.css`. The sizes below assume a 16 px browser default.

| Role | Token | Up to 760 px | Wider screens |
| --- | --- | --- | --- |
| Key figure | `--zy-display` | 30 | 30–40 |
| Page | `--zy-title` | 26 | 32 |
| Section | `--zy-section` | 20 | 22 |
| Subheading | `--zy-subhead` | 18 | 18 |
| Input | `--zy-input` | 16 | 16 |
| Body and row title | `--zy-body` | 14 | 14 |
| Supporting text | `--zy-caption` | 13 | 13 |
| Status and date labels | `--zy-tag` | 12 | 12 |

Use Satoshi 900 for headings and key figures. Use Geist 500 for body copy and 600 for row titles. Use tabular digits and label every amount with its currency. Keep separate currencies separate. Allow large values to wrap.

Keep mobile toolbars aligned with their lists. Let rows grow with the text.

Use 16 px between controls, 20 px between panels and 21 px card radii by default. Use the received illustration only with successful payments. Use the folder for empty lists, receipt for invoice material and card for payment methods. The checkmark is decorative. Always include explicit status text. Pair every orb with an accessible customer or business name.

Keep named section links in the hash. Use `useOption` for bounded selections and `useDay` for business dates. Keep names, searches, customer details and typed amounts out of URLs. The payment verification callback owns `status`, so invoice filtering uses `invoiceStatus`.

See [Apple’s shape guidance](https://developer.apple.com/videos/play/wwdc2025/356/?time=222), [Next.js navigation](https://nextjs.org/docs/app/getting-started/linking-and-navigating#native-history-api) and [React external subscriptions](https://react.dev/reference/react/useSyncExternalStore).

## Components

- Surface accepts light or dark. Base UI dialogs and selects portal into Surface. Keep it unclipped and free of transformed ancestors. The zy-flow and zy-row utilities provide vertical and horizontal groups.
- Button defaults to type button. Specify submit for forms. Use primary for the main save, ink for creation, secondary or quiet for alternatives, danger for removal. Busy disables repeat clicks. Give every icon button an accessible name.
- Input and Select connect labels, hints and errors using React useId. Toggle is a labelled switch. Validate before submission and again on the server. Display corrective text close to the field.
- Navigation takes links and the current href. Use up to four short labels. Below 761 px it becomes a fixed bottom bar. Reserve 100 px plus the bottom safe area at the end of content.
- PaymentTable takes a local array of unique IDs, customer names, integer pesewas, methods and statuses. Search, method and status combine. The amount header sorts in either direction. Filters reset pagination. Pagination is one-based. Phone layouts show method under customer names. Use server pagination for remote datasets and a currency-specific formatter for other assets.
- Overlay wraps a single ref-capable trigger and renders children with a close callback. Use drawer for a short task that benefits from the underlying page. Use the centred dialog for confirmation. Provide a clear cancel action. Close after successful submission. Keep draft persistence in the parent. Avoid stacking overlays.
- Keep Notice mounted so assistive technology can announce new messages. Provide dismiss. Feedback handles loading, empty and error states. Offer a retry for recoverable errors. Give long processes explicit progress text.

## Motion and accessibility

Press scales to 97% over 140 ms. Drawers enter over 240 ms with a 22 px offset. Respect reduced motion, avoid decorative looping and keep data updates instant. Maintain 44 px primary targets, clear keyboard focus, text status labels and at least 4.5 to 1 normal text contrast. Test keyboard navigation, Escape, focus return, zoom, long names, zero results and safe areas. Check VoiceOver and physical iPhone Safari before rollout.

## References

[React useId](https://react.dev/reference/react/useId) · [Base UI Dialog](https://base-ui.com/react/components/dialog) · [Select](https://base-ui.com/react/components/select) · [Switch](https://base-ui.com/react/components/switch) · [WCAG 2.2](https://www.w3.org/WAI/WCAG22/quickref/) · [Mobbin dashboard research](https://mobbin.com/blog/what-good-dashboard-design-looks-like)


## Version 1.1

Use @base-ui/react 1.10.0 for Dialog, Select and Switch. The standalone gallery includes these components. In the Zyra repository use the updated package manifest and lockfile with the existing Socket Firewall workflow. The application’s older Radix screens remain separate.

Select takes an options array with label and value strings. Its change handler receives a string. Toggle accepts Base UI Switch props including onCheckedChange. Keep the filter results count visible when filters are applied. Use the error panel for failed requests and reserve the folder for empty results.

### Artwork

Use Illustration with one of these kind values. SVG files can also be used directly. The gallery previews selections in memory. Choose one illustration per working surface. Use a layered strip for the date range, collection context or sale channel when it helps interpret the content.

| Context | Choices |
| --- | --- |
| Landing | offers, checkout, invoicing, revenue |
| Dashboard | received, chrome, wallet, growth, paid, folder, receipt, card |
| Error | issue |

The silver coin has no denomination. Only the received and paid illustrations include a separate green success indicator. The prices and statuses in the gallery are examples.

### Motion and feedback

Use the controls in `feedback.tsx` with `system.css` on merchant and checkout screens.

- `FeedbackLabel` layers the idle and busy labels in the same grid cell. Keep the button mounted so the 120 ms crossfade preserves focus and width. Disable repeat actions in the owning form.
- Use `CopyLabel` after clipboard success and `PaymentCheck` alongside an explicit paid status after confirmation. Keep amounts, balance changes and navigation immediate.
- Keep `InlineNotice` mounted and change its `visible` prop. Use the existing `Notice` for dismissible toasts. Both hide dismissed content from assistive technology immediately.
- `Loading` pairs real status text with two placeholder bars. The pulse stops after three cycles.
- Use the 140 ms press, 150 ms select and 240 ms drawer or switch transitions. Preserve the trigger origin and let interrupted transitions reverse. Never delay a command until motion ends.

Test with reduced motion, rapid clicks and Escape during entry. Check touch feedback on a phone. See [Base UI Dialog](https://base-ui.com/react/components/dialog), [CSS starting styles](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@starting-style) and [reduced motion](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion).
