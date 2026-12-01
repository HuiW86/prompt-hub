import { writeClipboard } from "../../hooks/useClipboard";
import { useToastStore } from "../../stores/toastStore";
import { toUserMessage } from "../../utils/errorMessage";

export const matches = (
  query: string,
  ...values: (string | null | undefined)[]
) =>
  values.some((value) =>
    value?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );

export async function copyValue(
  value: string,
  record?: () => Promise<unknown>,
) {
  try {
    await writeClipboard(value);
  } catch (err) {
    useToastStore.getState().showError(toUserMessage(err, "复制失败"));
    return;
  }
  useToastStore.getState().show("已复制");
  try {
    await record?.();
  } catch {
    useToastStore.getState().showError("已复制，使用次数未记入");
  }
}

export const resourceKinds = {
  link: "链接",
  command: "快捷指令",
  credential: "凭证引用",
  text: "文本",
};
