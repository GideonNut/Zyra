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

The CSS is the source of truth. Use Satoshi 900 at 32, 22 and 18 px for titles. Geist 500 at 14 px carries body copy, 13 px for supporting text and 16 px for form values. Use tabular digits and label every amount with its currency. Keep separate currencies separate. Allow large values to wrap.

Use 16 px between controls, 20 px between panels and 21 px card radii. The date strip belongs behind its related card. Use the received illustration only with successful payments. Use the folder for empty lists, receipt for invoice material and card for payment methods. The checkmark is decorative. Always include explicit status text. Pair every orb with an accessible customer or business name.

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
