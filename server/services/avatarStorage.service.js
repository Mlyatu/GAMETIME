const cloudinary = require('cloudinary').v2;

function uploadAvatar(buffer, userUuid) {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, CLOUDINARY_UPLOAD_PRESET } = process.env;
  const usesUnsignedPreset = Boolean(CLOUDINARY_UPLOAD_PRESET);
  if (!CLOUDINARY_CLOUD_NAME || (!usesUnsignedPreset && (!CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET))) {
    const error = new Error('Avatar image storage is not configured. Contact the administrator.');
    error.statusCode = 503;
    error.code = 'AVATAR_STORAGE_NOT_CONFIGURED';
    throw error;
  }

  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    ...(usesUnsignedPreset ? {} : { api_key: CLOUDINARY_API_KEY, api_secret: CLOUDINARY_API_SECRET }),
    secure: true,
  });

  return new Promise((resolve, reject) => {
    const uploadOptions = {
      resource_type: 'image',
    };
    const finishUpload = (error, result) => {
      if (error) {
        if (error.http_code === 403 || error.statusCode === 403) {
          const forbidden = new Error(
            'Cloudinary refused the avatar upload (403). Verify the Cloud Name and API credentials belong to the same product environment and that the API key permits uploads. A configured unsigned upload preset can be used if the key is restricted.'
          );
          forbidden.statusCode = 502;
          forbidden.code = 'AVATAR_STORAGE_FORBIDDEN';
          forbidden.cause = error;
          return reject(forbidden);
        }
        return reject(error);
      }
      if (!result || !result.secure_url) {
        return reject(new Error('Cloudinary did not return a secure avatar URL'));
      }
      return resolve(result.secure_url);
    };
    const upload = usesUnsignedPreset
      ? cloudinary.uploader.unsigned_upload_stream(CLOUDINARY_UPLOAD_PRESET, uploadOptions, finishUpload)
      : cloudinary.uploader.upload_stream(
          {
            ...uploadOptions,
            folder: 'gametime/avatars',
            public_id: userUuid,
            overwrite: true,
            transformation: [{ width: 500, height: 500, crop: 'fill' }],
          },
          finishUpload
        );
    upload.end(buffer);
  });
}

module.exports = { uploadAvatar };
