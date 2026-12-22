export const TRAFFIC_LIMIT_CATEGORIES_CONTROLLER = 'traffic-limit-categories' as const;

export const TRAFFIC_LIMIT_CATEGORIES_ROUTES = {
    GET_ALL: '', // get
    GET: (uuid: string) => `${uuid}`, // get
    CREATE: '', // post
    UPDATE: '', // patch
    DELETE: (uuid: string) => `${uuid}`, // delete
} as const;
