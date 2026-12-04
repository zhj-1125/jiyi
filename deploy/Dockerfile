# 寄意 · 腾讯云云托管（CloudBase Run）镜像
# 官方说明：云托管基于 x86（amd64）运行，不支持 ARM 镜像。
# 监听 0.0.0.0，端口读取环境变量 PORT（默认 80）。
FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONPATH=/app/app \
    JIYI_CORPUS_DIR=/app/corpus \
    PORT=80

# 在上海地域云端构建时，用腾讯云 PyPI 镜像加快安装。
RUN pip config set global.index-url https://mirrors.cloud.tencent.com/pypi/simple/ \
    && pip config set global.trusted-host mirrors.cloud.tencent.com

COPY app/requirements.txt /app/app/requirements.txt
RUN pip install --no-cache-dir -r /app/app/requirements.txt

COPY app/ /app/app/
COPY corpus/ /app/corpus/
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

EXPOSE 80

ENTRYPOINT ["/app/docker-entrypoint.sh"]
