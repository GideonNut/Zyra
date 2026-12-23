"use client";

import { Select } from "@base-ui/react/select";
import type { ComponentPropsWithRef, ReactNode, RefObject } from "react";
import { Check, ChevronDown } from "./icons";

export type ChoiceOption = { label: string; value: string };

type Props = Pick<
  ComponentPropsWithRef<"button">,
  | "id"
  | "ref"
  | "onBlur"
  | "aria-label"
  | "aria-labelledby"
  | "aria-describedby"
  | "aria-invalid"
> & {
  options: ChoiceOption[];
  name?: string;
  value?: string;
  defaultValue?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  onChange?: (value: string) => void;
  container?: RefObject<HTMLDivElement | null>;
  icon?: ReactNode;
};

export function SelectControl({
  options,
  name,
  value,
  defaultValue,
  disabled,
  required,
  placeholder,
  onChange,
  container,
  icon,
  ...trigger
}: Props) {
  return (
    <Select.Root<string>
      items={options}
      name={name}
      value={placeholder && value === "" ? null : value}
      defaultValue={
        value === undefined
          ? (defaultValue ?? (placeholder ? null : options[0]?.value))
          : undefined
      }
      disabled={disabled}
      required={required}
      onValueChange={(next) => {
        if (next !== null) onChange?.(next);
      }}
    >
      <Select.Trigger {...trigger} className="zy-choice">
        {icon}
        <Select.Value className="zy-choice-value" placeholder={placeholder} />
        <Select.Icon className="zy-choice-arrow">
          <ChevronDown size={18} aria-hidden />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal container={container}>
        <Select.Positioner
          className="zy-float"
          sideOffset={6}
          alignItemWithTrigger={false}
        >
          <Select.Popup className="zy-options">
            <Select.List className="zy-option-list">
              {options.map((option) => (
                <Select.Item
                  key={option.value}
                  value={option.value}
                  className="zy-option"
                >
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator keepMounted className="zy-choice-check">
                    <Check size={17} aria-hidden />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
