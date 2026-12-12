import type { MessageEntry } from "../index.ts";
import type { omp as en } from "../en/omp.ts";

export const omp = {
  finding: "Поиск OMP…",
  "source.other": "управляет {name}",
  "source.studio": "управляет omp-studio",
  "source.user": "установлен вами",
  downloading: "Загрузка OMP {version}…",
  "downloading.latest": "Поиск последней версии…",
  progress: "Загружено {done} из {total}",
  verifying: "Проверка…",
  verifyFailed: "Файл не прошёл проверку и был удалён.",
  "takeover.title": "Найден скрипт запуска OMP",
  "takeover.body":
    "Studio не может запустить OMP через скрипт, например после установки через npm. Можно установить отдельную официальную копию и добавить её папку в начало пользовательского PATH. Текущая установка сохранится.",
  "takeover.exeTitle": "Найдена установленная копия OMP",
  "takeover.exeBody":
    "Studio может установить отдельную официальную копию OMP и добавить её папку в начало пользовательского PATH. Текущая установка сохранится.",
  "takeover.otherTitle": "Обнаружена версия OMP под управлением {name}",
  "takeover.otherBody":
    "Studio может установить отдельную официальную копию OMP и добавить её папку в начало пользовательского PATH. Копия под управлением {name} сохранится, но получит более низкий приоритет.",
  "takeover.bodyStudioOnly":
    "Studio не может запустить OMP через скрипт, например после установки через npm. Можно установить отдельную официальную копию для Studio. Текущая установка сохранится.",
  "takeover.exeBodyStudioOnly":
    "Можно установить отдельную официальную копию OMP только для Studio. Терминал продолжит использовать текущую версию.",
  "takeover.otherBodyStudioOnly":
    "Можно установить отдельную официальную копию OMP только для Studio. Копия под управлением {name} сохранится. Терминал продолжит использовать текущую версию.",
  "takeover.keepOther": "Использовать версию от {name}",
  "takeover.where": "Путь: {path}",
  "takeover.whereVersion": "Путь: {path} · {version}",
  "takeover.yes": "Управлять через Studio",
  "takeover.confirmTitle": "Разрешить Studio управлять OMP?",
  "takeover.switch": "Передать управление в Studio",
  "takeover.no": "Отмена",
  "takeover.keep": "Использовать мою копию OMP",
  "takeover.declined": "Этот способ установки пока не поддерживается.",
  "unusable.title": "Не удаётся запустить эту копию OMP",
  reconsider: "Выбрать заново",
  addPath: "Терминал",
  "addPath.note": "Чтобы изменения вступили в силу, перезапустите открытые терминалы",
  "addPath.yes": "Добавить в PATH",
  "addPath.failed": "Не удалось изменить пользовательский PATH: {message}",
  outdated: "Установлен OMP {current}. Требуется версия {min} или новее.",
  upgrade: "Обновить",
  upgrading: "Обновление…",
  upgradeDone: "Обновление завершено.",
  upgradeFailed: "Не удалось обновить OMP. Код выхода: {code}.",
  updateByManager: "Обновите OMP через {name}.",
  updatedTo: "OMP обновлён до версии {version}. Она будет использоваться в новых задачах.",
  checkUpdate: "Проверить обновления",
  checkFailed: "Не удалось проверить обновления: {message}",
  upToDate: "Установлена последняя версия",
  newVersion: "Доступна новая версия {version}",
  "autoUpdate.noteOther": "Новые версии устанавливаются вручную",
  path: "Путь к OMP",
  "error.title": "Не удалось запустить OMP",
  "error.discover": "Не удалось найти рабочую копию OMP.",
  "error.download": "Не удалось загрузить OMP с сервера сборок. Проверьте подключение к сети и повторите попытку.",
  "error.verify": "Загруженный файл не прошёл проверку и был удалён. При повторной попытке он будет скачан заново.",
  "error.install": "Не удалось поместить OMP в папку установки.",
  "error.path": "Не удалось изменить пользовательский PATH.",
  "error.details": "Показать подробности",
  retry: "Повторить",
  openSettings: "Открыть настройки",
  "missing.title": "Требуется установить OMP",
  "missing.body":
    "Studio может загрузить официальную версию OMP с {source} (около {size}), добавить её папку в пользовательский PATH и автоматически обновлять OMP.",
  "missing.bodyNoSize":
    "Studio может загрузить официальную версию OMP с {source}, добавить её папку в пользовательский PATH и автоматически обновлять OMP.",
  "missing.bodyStudioOnly":
    "Studio может загрузить с {source} отдельную официальную копию OMP (около {size}) и автоматически обновлять её.",
  "missing.bodyNoSizeStudioOnly":
    "Studio может загрузить с {source} отдельную официальную копию OMP и автоматически обновлять её.",
  "missing.titleVersion": "Требуется OMP {version}",
  install: "Загрузить и установить",
  recheck: "Уже установлено. Проверить снова",
  cancelDownload: "Отменить загрузку",
} satisfies Partial<Record<keyof typeof en, MessageEntry>>;
