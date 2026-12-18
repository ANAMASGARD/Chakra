import {
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const uploadsBucket = "uploads";

function getStorageClient(): S3Client {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3;
  const region = process.env.AWS_REGION;
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;

  if (!endpoint || !region || !accessKeyId || !secretAccessKey) {
    throw new Error("Neon Object Storage env vars are not set");
  }

  return new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
}

export async function probeObjectStorage(): Promise<{
  bucket: string;
  key: string;
}> {
  const client = getStorageClient();
  await client.send(new HeadBucketCommand({ Bucket: uploadsBucket }));

  const key = `health-checks/${Date.now()}.txt`;
  await client.send(
    new PutObjectCommand({
      Bucket: uploadsBucket,
      Key: key,
      Body: "chakra-neon-storage-ok",
      ContentType: "text/plain",
    }),
  );

  return { bucket: uploadsBucket, key };
}
