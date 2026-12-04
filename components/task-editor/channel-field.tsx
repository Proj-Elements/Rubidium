import { Alert, Button, Chip, Label, ListBox, Select } from "@heroui/react";
import type { Channel } from "@/lib/types";
import { useTranslations } from "../locale-provider";
import type { DraftFieldsProps } from "./field-props";

export function ChannelField({
  draft,
  onChange,
  channels,
  selectedChannel,
  onOpenSettings,
}: DraftFieldsProps & {
  channels: Channel[];
  selectedChannel: Channel | null;
  onOpenSettings: () => void;
}) {
  const { t } = useTranslations();
  const showBarkMissingWarning = selectedChannel?.type === "bark" && !selectedChannel.credentialConfigured;

  return (
    <div className="flex flex-col gap-2">
      <Select
        fullWidth
        selectedKey={draft.deviceId}
        variant="secondary"
        onSelectionChange={(key) => onChange({ deviceId: String(key ?? "default") })}
      >
        <Label>{t("reminder.channel")}</Label>
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {channels.length === 0 ? (
              <ListBox.Item id="default" textValue={t("reminder.detail.defaultChannel")}>
                <div className="flex items-center justify-between gap-2">
                  <span>{t("reminder.detail.defaultChannel")}</span>
                  <Chip size="sm" variant="soft">
                    {t("channel.default")}
                  </Chip>
                </div>
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ) : channels.map((channel) => (
              <ListBox.Item key={channel.id} id={channel.id} textValue={channel.name}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate">{channel.name}</span>
                  <Chip color={channel.isDefault ? "accent" : "default"} size="sm" variant="soft">
                    {channel.isDefault ? t("channel.default") : channel.type === "bark" ? "Bark" : "Ntfy"}
                  </Chip>
                </div>
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>

      {showBarkMissingWarning && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{t("reminder.barkMissing")}</Alert.Description>
            <Button className="mt-2" size="sm" variant="outline" onPress={onOpenSettings}>
              {t("reminder.openSettings")}
            </Button>
          </Alert.Content>
        </Alert>
      )}
    </div>
  );
}
