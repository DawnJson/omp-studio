import type { MessageEntry } from "../index.ts";
import type { omp as en } from "../en/omp.ts";

export const omp = {
  finding: "Поиск omp…",
  "source.other": "под управлением {name}",
  "source.studio": "под управлением omp-studio",
  "source.user": "установлен вами",
  downloading: "Загрузка omp {version}…",
  "downloading.latest": "Поиск последней версии…",
  progress: "Загружено {done} из {total}",
  verifying: "Проверка…",
  verifyFailed: "Файл не прошёл проверку и был удалён.",
  "takeover.title": "Найден скрипт запуска omp",
  "takeover.body":
    "Studio не может запустить omp через скрипт, например после установки через npm. Можно установить отдельную официальную копию и добавить её папку в начало пользовательского PATH. Текущая установка сохранится.",
  "takeover.exeTitle": "Найдена установленная копия omp",
  "takeover.exeBody":
    "Studio может установить отдельную официальную копию omp и добавить её папку в начало пользовательского PATH. Текущая установка сохранится.",
  "takeover.otherTitle": "Обнаружена версия omp под управлением {name}",
  "takeover.otherBody":
    "Studio может установить отдельную официальную копию omp и добавить её папку в начало пользовательского PATH. Копия под управлением {name} сохранится, но получит более низкий приоритет.",
  "takeover.bodyStudioOnly":
    "Studio не может запустить omp через скрипт, например после установки через npm. Можно установить отдельную официальную копию для Studio. Текущая установка сохранится.",
  "takeover.exeBodyStudioOnly":
    "Можно установить отдельную официальную копию omp только для Studio. Терминал продолжит использовать текущую версию.",
  "takeover.otherBodyStudioOnly":
    "Можно установить отдельную официальную копию omp только для Studio. Копия под управлением {name} сохранится. Терминал продолжит использовать текущую версию.",
  "takeover.keepOther": "Использовать версию от {name}",
  "takeover.where": "Путь: {path}",
  "takeover.whereVersion": "Путь: {path} · {version}",
  "takeover.yes": "Управлять через Studio",
  "takeover.confirmTitle": "Разрешить Studio управлять omp?",
  "takeover.switch": "Передать управление Studio",
  "takeover.no": "Отмена",
  "takeover.keep": "Использовать мою копию omp",
  "takeover.declined": "Этот способ установки пока не поддерживается.",
  "unusable.title": "Не удаётся запустить эту копию omp",
  reconsider: "Выбрать заново",
  addPath: "Терминал",
  "addPath.note": "Чтобы изменения вступили в силу, перезапустите открытые терминалы",
  "addPath.yes": "Добавить в PATH",
  "addPath.failed": "Не удалось изменить пользовательский PATH: {message}",
  outdated: "Установлен omp {current}. Требуется версия {min} или новее.",
  upgrade: "Обновить",
  upgrading: "Обновление…",
  upgradeDone: "Обновление завершено.",
  upgradeFailed: "Не удалось обновить omp. Код выхода: {code}.",
  updateByManager: "Обновите omp через {name}.",
  updatedTo: "omp обновлён до версии {version}. Она будет использоваться в новых задачах.",
  checkUpdate: "Проверить обновления",
  checkFailed: "Не удалось проверить обновления: {message}",
  upToDate: "Установлена последняя версия",
  newVersion: "Доступна новая версия {version}",
  "autoUpdate.noteOther": "Новые версии устанавливаются вручную",
  path: "Путь к omp",
  "error.title": "Не удалось запустить omp",
  "error.discover": "Не удалось найти рабочую копию omp.",
  "error.download": "Не удалось загрузить omp с сервера сборок. Проверьте подключение к сети и повторите попытку.",
  "error.verify": "Загруженный файл не прошёл проверку и был удалён. При повторной попытке он будет скачан заново.",
  "error.install": "Не удалось поместить omp в папку установки.",
  "error.path": "Не удалось изменить пользовательский PATH.",
  "error.details": "Показать подробности",
  retry: "Повторить",
  openSettings: "Открыть настройки",
  "missing.title": "Требуется установить omp",
  "missing.body":
    "Studio может загрузить официальную версию omp с {source} (около {size}), добавить её папку в пользовательский PATH и автоматически обновлять omp.",
  "missing.bodyNoSize":
    "Studio может загрузить официальную версию omp с {source}, добавить её папку в пользовательский PATH и автоматически обновлять omp.",
  "missing.bodyStudioOnly":
    "Studio может загрузить с {source} отдельную официальную копию omp (около {size}) и автоматически обновлять её.",
  "missing.bodyNoSizeStudioOnly":
    "Studio может загрузить с {source} отдельную официальную копию omp и автоматически обновлять её.",
  "missing.titleVersion": "Требуется omp {version}",
  install: "Загрузить и установить",
  recheck: "Уже установлено. Проверить снова",
  cancelDownload: "Отменить загрузку",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
