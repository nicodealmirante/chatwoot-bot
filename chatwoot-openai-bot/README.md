# Chatwoot OpenAI Bot

Bot simple para responder conversaciones de Chatwoot usando OpenAI.

## Requisitos
- Node.js 18 o superior
- Cuenta de Chatwoot
- API key de OpenAI

## Instalación

```bash
npm install
```

## Variables de entorno

Copiar `.env.example` a `.env` y completar:

```bash
cp .env.example .env
```

## Ejecutar

```bash
npm start
```

## Endpoint webhook

```bash
POST /chatwoot/webhook
```

## Configuración en Chatwoot

1. Ir a Settings > Integrations > Webhooks
2. Crear webhook apuntando a:
   `https://tu-dominio.com/chatwoot/webhook`
3. Suscribirse a `message_created`
4. Copiar el webhook secret y guardarlo en `.env`

## Notas
- No subir `.env` al repo
- Se valida la firma del webhook
- Solo responde mensajes entrantes de texto
