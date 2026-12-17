import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'


export async function middleware(request: NextRequest) {
    let response = NextResponse.next({
        request: {
            headers: request.headers,
        },
    })

    try {
        const allCookies = request.cookies.getAll()
        const hasSupabaseAuthCookie = allCookies.some(({ name }) =>
            name.startsWith('sb-')
        )

        if (!hasSupabaseAuthCookie) {
            return response
        }

        const supabase = createServerClient<any>(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
            {
                cookies: {
                    getAll() {
                        return allCookies
                    },
                    setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
                        cookiesToSet.forEach(({ name, value, options }) => {
                            request.cookies.set(name, value)
                        })
                        response = NextResponse.next({
                            request: {
                                headers: request.headers,
                            },
                        })
                        cookiesToSet.forEach(({ name, value, options }) =>
                            response.cookies.set(name, value, options)
                        )
                    },
                },
            }
        )

        // This will refresh session if needed
        const { data: { user } } = await supabase.auth.getUser()

        // Protected routes logic can be added here
        // For now we just refresh the session

    } catch (error) {
        // If you are here, the user is likely not signed in
        // or the environment variables are missing
        console.error('Middleware error:', error)
    }

    return response
}

export const config = {
    matcher: [
        /*
         * Match all request paths except for the ones starting with:
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico, robots.txt, llms.txt, openapi.json, sitemap XML files
         * - image files
         */
        '/((?!_next/static|_next/image|favicon.ico|robots.txt|llms.txt|openapi.json|sitemap.*\\.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
}
