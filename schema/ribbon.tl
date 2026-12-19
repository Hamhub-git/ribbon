// Ribbon TL (Type Language) Schema — Layer 1
// Constructor IDs are computed as IEEE CRC32 of the canonical signature
// (matching Telegram's MTProto 2.0 binary serialization rules).

// Primitives:
// int, long, double, string, bytes, int128, int256, Vector<T>, Bool

boolFalse = Bool;
boolTrue = Bool;

// --- MTProto 2.0 Auth Key Exchange (Unencrypted Handshake) ---
req_pq_multi nonce:int128 = ResPQ;
resPQ nonce:int128 server_nonce:int128 pq:bytes server_public_key_fingerprints:Vector<long> = ResPQ;

req_DH_params nonce:int128 server_nonce:int128 p:bytes q:bytes public_key_fingerprint:long g_a_or_encrypted:bytes = Server_DH_Params;
server_DH_params_ok nonce:int128 server_nonce:int128 g:int dh_prime:bytes g_a:bytes server_time:int = Server_DH_Params;

set_client_DH_params nonce:int128 server_nonce:int128 g_b:bytes = Set_client_DH_params_answer;
dh_gen_ok nonce:int128 server_nonce:int128 new_nonce_hash1:int128 = Set_client_DH_params_answer;

// --- MTProto 2.0 Service Messages ---
ping ping_id:long = Pong;
pong msg_id:long ping_id:long = Pong;
msgs_ack msg_ids:Vector<long> = MsgsAck;
bad_msg_notification bad_msg_id:long bad_msg_seqno:int error_code:int = BadMsgNotification;
rpc_result req_msg_id:long result:bytes = RpcResult;
msg_container count:int messages:bytes = MessageContainer;

// --- Cloud Chats & Community (MTProto 2.0 Transit + Server-Side Cloud Encryption at Rest) ---
cloud.sendMessage peer_id:long random_id:long sender:string text:string reply_to:long = CloudMessageAck;
cloud.messageAck random_id:long server_msg_id:long peer_id:long date:int = CloudMessageAck;
cloud.newMessage server_msg_id:long peer_id:long sender:string text:string date:int reply_to:long = Update;
cloud.getHistory peer_id:long limit:int offset_id:long = CloudHistory;
cloud.history peer_id:long messages:Vector<bytes> = CloudHistory;
cloud.createPost random_id:long author:string handle:string title:string caption:string tag:string palette:int aspect:int = CloudPostAck;
cloud.postAck random_id:long post_id:long date:int = CloudPostAck;

// --- 1v1 Secret Chats (Default E2EE — Server Blind Relay, Zero Cloud Plaintext) ---
secret.requestEncryption chat_id:long random_id:long g_a:bytes = SecretChatUpdate;
secret.acceptEncryption chat_id:long g_b:bytes key_fingerprint:long = SecretChatUpdate;
secret.sendEncrypted chat_id:long random_id:long key_fingerprint:long encrypted_data:bytes = SecretMessageAck;
secret.messageAck random_id:long chat_id:long date:int = SecretMessageAck;
secret.newEncrypted chat_id:long random_id:long key_fingerprint:long date:int encrypted_data:bytes = Update;

// Inner E2EE plaintext payload (encrypted with 1v1 DH shared key via AES-256-IGE)
decryptedMessageLayer layer:int in_seq_no:int out_seq_no:int random_bytes:bytes ttl:int message:bytes = DecryptedMessageLayer;
decryptedMessage random_id:long ttl:int text:string = DecryptedMessage;
decryptedMessageActionRequestKey exchange_id:long g_a:bytes = DecryptedMessage;
decryptedMessageActionAcceptKey exchange_id:long g_b:bytes key_fingerprint:long = DecryptedMessage;
decryptedMessageActionSetTTL ttl_seconds:int = DecryptedMessage;
decryptedMessageActionSetScreenshot allow_screenshots:Bool = DecryptedMessage;
decryptedMessageActionScreenshotTaken = DecryptedMessage;
