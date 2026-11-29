import { Select } from '@base-ui/react/select';

export type PickerItem = { value: string; label: string };

type Props = { label: string; value: string; items: PickerItem[]; onChange: (value: string) => void };

export function Picker({ label, value, items, onChange }: Props) {
  return (
    <Select.Root items={items} value={value} onValueChange={next => onChange(String(next))}>
      <Select.Trigger className="select" aria-label={label} title={label}>
        <Select.Value className="select-value" />
        <Select.Icon className="select-icon">▾</Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="select-positioner" sideOffset={4} alignItemWithTrigger={false}>
          <Select.Popup className="select-popup">
            <Select.List className="select-list">
              {items.map(item => (
                <Select.Item key={item.value} value={item.value} className="select-item">
                  <Select.ItemIndicator className="select-check">✓</Select.ItemIndicator>
                  <Select.ItemText className="select-text">{item.label}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
