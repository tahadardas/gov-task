ARG BASE_IMAGE
FROM ${BASE_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends nginx systemd openssl ca-certificates \
    && apt-get clean
RUN useradd --system --no-create-home --shell /usr/sbin/nologin govtask-api \
    && useradd --system --no-create-home --shell /usr/sbin/nologin govtask-proxy \
    && mkdir -p /etc/govtask/tls /opt/govtask/api/wwwroot /run/govtask-nginx \
         /var/log/govtask-nginx /var/lib/govtask-nginx /var/lib/govtask-api/keys \
    && touch /etc/govtask/api.env \
    && chmod 600 /etc/govtask/api.env \
    && chown -R govtask-proxy:govtask-proxy /run/govtask-nginx /var/log/govtask-nginx /var/lib/govtask-nginx
COPY govtask-api.service govtask-nginx.service /etc/systemd/system/
COPY nginx-main.conf.template /etc/govtask/nginx.conf
COPY nginx.conf.template /etc/govtask/nginx-site.conf
RUN openssl req -x509 -newkey rsa:2048 -nodes -keyout /etc/govtask/tls/server.key \
      -out /etc/govtask/tls/fullchain.pem -days 1 -subj /CN=govtask.example.invalid \
      -addext subjectAltName=DNS:govtask.example.invalid 2>/tmp/test-ca-generation.log \
    && cp /etc/govtask/tls/fullchain.pem /etc/govtask/tls/api-ca.pem \
    && chown -R govtask-proxy:govtask-proxy /etc/govtask/tls \
    && chmod 600 /etc/govtask/tls/server.key
# Certificates above are synthetic test-only keys, never production/package output.
CMD ["/bin/sh", "-ec", "dotnet --list-runtimes; systemd-analyze verify /etc/systemd/system/govtask-api.service /etc/systemd/system/govtask-nginx.service"]
