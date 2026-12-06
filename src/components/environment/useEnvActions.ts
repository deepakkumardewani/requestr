"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useEnvironmentsStore } from "@/stores/useEnvironmentsStore";

type UseEnvActionsOptions = {
  selectedEnvId: string | null;
  onSelect: (id: string) => void;
};

/** Per-environment actions shared by the list menu, context menu and header. */
export function useEnvActions({
  selectedEnvId,
  onSelect,
}: UseEnvActionsOptions) {
  const t = useTranslations("environment");
  const { environments, deleteEnv, duplicateEnv, setActiveEnv } =
    useEnvironmentsStore();

  function duplicate(envId: string) {
    const copy = duplicateEnv(envId);
    if (!copy) return;
    onSelect(copy.id);
    toast.success(t("duplicatedToast", { name: copy.name }));
  }

  function activate(envId: string) {
    const env = environments.find((e) => e.id === envId);
    if (!env) return;
    setActiveEnv(envId);
    toast.success(t("activatedToast", { name: env.name }));
  }

  function remove(envId: string) {
    const name =
      environments.find((e) => e.id === envId)?.name ?? t("deleteFallbackName");
    const fallback = environments.filter((e) => e.id !== envId).at(-1)?.id;

    deleteEnv(envId);
    toast.success(t("deletedToast", { name }));
    if (selectedEnvId === envId && fallback) onSelect(fallback);
  }

  return { duplicate, activate, remove };
}
