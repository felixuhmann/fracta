import { AccessToken } from 'livekit-server-sdk'

export const controlTopic = 'percept.control'
export const eventTopic = 'percept.event'
export const workerIdentity = 'fracta'
export const ownerIdentity = 'owner'

export async function accessToken(input: {
  apiKey: string
  apiSecret: string
  identity: string
  room: string
  name: string
  kind?: string
  attributes?: Record<string, string>
}) {
  const token = new AccessToken(input.apiKey, input.apiSecret, {
    identity: input.identity,
    name: input.name,
    ttl: '6h',
    attributes: input.attributes
  })
  if (input.kind) token.kind = input.kind
  token.addGrant({
    roomJoin: true,
    room: input.room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true
  })
  return token.toJwt()
}

export function meetUrl(livekitUrl: string, token: string) {
  const params = new URLSearchParams({ liveKitUrl: livekitUrl, token })
  return 'https://meet.livekit.io/custom?' + params.toString()
}

export interface RoomHandlers {
  onJoin(identity: string): void
  onLeave(identity: string): void
  onEvent(identity: string, event: Record<string, unknown>): void
}

export interface JoinedRoom {
  localIdentity: string
  sendControl(to: string, message: unknown): Promise<void>
  close(): Promise<void>
}

export type OpenRoom = (args: { url: string; token: string; handlers: RoomHandlers }) => Promise<JoinedRoom>

export async function openLiveKitRoom(args: {
  url: string
  token: string
  handlers: RoomHandlers
}): Promise<JoinedRoom> {
  const { Room, RoomEvent } = await import('@livekit/rtc-node')
  const room = new Room()
  room.on(RoomEvent.ParticipantConnected, (participant) => args.handlers.onJoin(participant.identity))
  room.on(RoomEvent.ParticipantDisconnected, (participant) => args.handlers.onLeave(participant.identity))
  room.on(RoomEvent.ChatMessage, (message, participant) => {
    if (!participant || message.generated || !message.message.trim()) return
    args.handlers.onEvent(participant.identity, {
      type: 'user_transcript',
      text: message.message,
      final: true
    })
  })
  room.registerTextStreamHandler(eventTopic, (reader, info) => {
    void reader
      .readAll()
      .then((text) => {
        try {
          const event = JSON.parse(text) as unknown
          if (!event || typeof event !== 'object' || Array.isArray(event)) return
          args.handlers.onEvent(info.identity, event as Record<string, unknown>)
        } catch {
          return
        }
      })
      .catch(() => undefined)
  })
  await room.connect(args.url, args.token, { autoSubscribe: true, dynacast: false })
  const local = room.localParticipant
  if (!local) throw new Error('LiveKit connected without a local participant')
  return {
    localIdentity: local.identity,
    sendControl(to, message) {
      return local
        .sendText(JSON.stringify(message), {
          topic: controlTopic,
          destinationIdentities: [to]
        })
        .then(() => undefined)
    },
    close() {
      return room.disconnect()
    }
  }
}
