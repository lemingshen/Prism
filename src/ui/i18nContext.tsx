import { createContext, type ComponentChildren, type JSX } from "preact";
import { useContext, useMemo } from "preact/hooks";
import {
  createTranslator,
  type I18nKey,
  type ResolvedUiLocale,
  type TranslatorFn,
} from "../core/i18n";

export interface I18nContextValue {
  locale: ResolvedUiLocale;
  t: TranslatorFn;
}

const DEFAULT_VALUE: I18nContextValue = {
  locale: "en-US",
  t: createTranslator("en-US"),
};

const I18nContext = createContext<I18nContextValue>(DEFAULT_VALUE);

export function I18nProvider({
  locale,
  children,
}: {
  locale: ResolvedUiLocale;
  children: ComponentChildren;
}): JSX.Element {
  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: (key: I18nKey, vars?: Record<string, string | number>) =>
        createTranslator(locale)(key, vars),
    }),
    [locale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
