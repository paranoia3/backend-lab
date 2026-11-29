"""Локальный сервер курса «Backend Лаборатория».

Отдаёт страницы курса и хранит прогресс (отметки задач, тема, открытые вкладки)
в файле progress.json рядом с этим скриптом — он переживает перезагрузку ноутбука,
очистку браузера и смену браузера.

Запуск: двойной щелчок по «Запустить курс.bat» или
    python serve.py            # http://localhost:8790
    python serve.py 8800       # другой порт
"""
import json
import os
import shutil
import sys
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROGRESS = ROOT / 'progress.json'
BACKUP = ROOT / 'progress.backup.json'
MAX_BODY = 1_000_000
lock = threading.RLock()  # чтение+слияние+запись одним куском, даже если запросы пришли одновременно


def read_progress() -> dict:
    try:
        data = json.loads(PROGRESS.read_text(encoding='utf-8'))
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        # файл повреждён — пробуем резервную копию
        try:
            return json.loads(BACKUP.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return {}


def write_progress(data: dict) -> None:
    with lock:
        if PROGRESS.exists():
            shutil.copyfile(PROGRESS, BACKUP)
        tmp = PROGRESS.with_suffix('.tmp')
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True), encoding='utf-8')
        os.replace(tmp, PROGRESS)  # атомарно: файл никогда не останется наполовину записанным


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        # страницы курса всегда свежие, без кэша браузера
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def send_json(self, code: int, obj) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split('?')[0] == '/api/progress':
            return self.send_json(200, read_progress())
        return super().do_GET()

    def do_POST(self):
        if self.path.split('?')[0] != '/api/progress':
            return self.send_json(404, {'error': 'not found'})
        length = int(self.headers.get('Content-Length') or 0)
        if length > MAX_BODY:
            return self.send_json(413, {'error': 'too large'})
        try:
            data = json.loads(self.rfile.read(length).decode('utf-8') or '{}')
        except ValueError:
            return self.send_json(400, {'error': 'bad json'})
        # тело: {"set": {"ключ": "значение", ...}, "del": ["ключ", ...]} — только изменения
        to_set = data.get('set', {}) if isinstance(data, dict) else None
        to_del = data.get('del', []) if isinstance(data, dict) else None
        if (not isinstance(to_set, dict) or not isinstance(to_del, list)
                or not all(isinstance(k, str) and isinstance(v, str) for k, v in to_set.items())
                or not all(isinstance(k, str) for k in to_del)):
            return self.send_json(400, {'error': 'expected {"set": {...}, "del": [...]}'})
        with lock:
            progress = read_progress()
            progress.update(to_set)
            for k in to_del:
                progress.pop(k, None)
            write_progress(progress)
        return self.send_json(200, {'saved': len(progress)})

    def log_message(self, fmt, *args):
        if self.command == 'POST' or not str(args[1] if len(args) > 1 else '').startswith(('2', '3')):
            super().log_message(fmt, *args)


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    port = int(args[0]) if args else 8790
    try:
        server = ThreadingHTTPServer(('127.0.0.1', port), Handler)  # только этот компьютер
    except OSError:
        print(f'Порт {port} занят. Возможно, курс уже запущен — открой http://localhost:{port}')
        print(f'Или запусти на другом порту: python serve.py {port + 1}')
        return
    url = f'http://localhost:{port}/'
    print(f'Backend Лаборатория: {url}')
    print(f'Прогресс сохраняется в {PROGRESS}')
    print('Не закрывай это окно, пока занимаешься. Остановить: Ctrl+C')
    if '--no-browser' not in sys.argv:
        threading.Timer(0.5, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nСервер остановлен, прогресс сохранён.')


if __name__ == '__main__':
    main()
