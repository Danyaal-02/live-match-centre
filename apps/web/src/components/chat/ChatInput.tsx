"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { chatFormSchema, type ChatFormValues } from "../../lib/schemas";
import { Button } from "../ui/Button";
import { Toast } from "../ui/Toast";

export function ChatInput({
  sending,
  error,
  onSubmitText,
}: {
  sending: boolean;
  error: string | null;
  onSubmitText: (text: string) => Promise<boolean>;
}) {
  const form = useForm<ChatFormValues>({
    resolver: zodResolver(chatFormSchema),
    defaultValues: { text: "" },
  });

  const textValue = form.watch("text");
  const validationError = form.formState.errors.text?.message ?? null;
  const displayError = error ?? validationError;

  const onValid = async (values: ChatFormValues) => {
    const ok = await onSubmitText(values.text);
    if (ok) {
      form.reset({ text: "" });
    }
  };

  return (
    <form onSubmit={form.handleSubmit((values) => void onValid(values))} noValidate className="space-y-2">
      <div className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Chat message
        </label>
        <input
          id="chat-input"
          type="text"
          maxLength={500}
          aria-invalid={Boolean(form.formState.errors.text)}
          {...form.register("text")}
          placeholder="Share your take…"
          className="min-w-0 flex-1 rounded-xl border border-white/15 bg-pitch-800 px-3 py-2 text-sm text-white placeholder:text-emerald-200/40"
        />
        <Button type="submit" disabled={sending || !textValue.trim()} className="font-bold">
          {sending ? "…" : "Send"}
        </Button>
      </div>
      {displayError && <Toast kind="error" text={displayError} className="py-1.5" />}
    </form>
  );
}
