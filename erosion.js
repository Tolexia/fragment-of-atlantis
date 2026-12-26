
import { createRandom } from './pattern.js';

// Wear of the cube, computed in cube space so that the body and the capstone break along the same lines:
// edges are rounded by a radius that varies along them, then concave chips are taken out of the edges,
// the corners and a few faces. The two pole vertices are spared: the tether and the capstone need them.

function hash( x, y, z ) {

    let h = Math.imul( x, 374761393 ) ^ Math.imul( y, 668265263 ) ^ Math.imul( z, 1440662683 );
    h = Math.imul( h ^ ( h >>> 13 ), 1274126177 );

    return ( ( h ^ ( h >>> 16 ) ) >>> 0 ) / 4294967296;

}

function noise( x, y, z ) {

    const ix = Math.floor( x ), iy = Math.floor( y ), iz = Math.floor( z );
    let fx = x - ix, fy = y - iy, fz = z - iz;
    fx = fx * fx * ( 3 - 2 * fx );
    fy = fy * fy * ( 3 - 2 * fy );
    fz = fz * fz * ( 3 - 2 * fz );

    const lerp = ( a, b, t ) => a + ( b - a ) * t;

    return lerp(
        lerp(
            lerp( hash( ix, iy, iz ), hash( ix + 1, iy, iz ), fx ),
            lerp( hash( ix, iy + 1, iz ), hash( ix + 1, iy + 1, iz ), fx ),
            fy
        ),
        lerp(
            lerp( hash( ix, iy, iz + 1 ), hash( ix + 1, iy, iz + 1 ), fx ),
            lerp( hash( ix, iy + 1, iz + 1 ), hash( ix + 1, iy + 1, iz + 1 ), fx ),
            fy
        ),
        fz
    );

}

function createChips( half, rand ) {

    const chips = [];
    const nearPole = ( center, margin ) => {

        const toTop = Math.hypot( center[ 0 ] - half, center[ 1 ] - half, center[ 2 ] - half );
        const toBottom = Math.hypot( center[ 0 ] + half, center[ 1 ] + half, center[ 2 ] + half );

        return Math.min( toTop, toBottom ) < margin;

    };

    // Edges
    for ( let axis = 0; axis < 3; axis ++ ) {

        for ( const s1 of [ - 1, 1 ] ) {

            for ( const s2 of [ - 1, 1 ] ) {

                const count = 2 + Math.floor( rand() * 3 );
                for ( let i = 0; i < count; i ++ ) {

                    const radius = 0.3 + rand() * rand() * 1.1;
                    const out = radius * ( 0.4 + rand() * 0.35 ) / Math.SQRT2;
                    const center = [ 0, 0, 0 ];
                    center[ axis ] = ( rand() * 2 - 1 ) * ( half - 0.8 );
                    center[ ( axis + 1 ) % 3 ] = s1 * ( half + out );
                    center[ ( axis + 2 ) % 3 ] = s2 * ( half + out );

                    if ( ! nearPole( center, radius + 1.6 ) ) chips.push( { center, radius } );

                }

            }

        }

    }

    // Corners
    for ( const sx of [ - 1, 1 ] ) {

        for ( const sy of [ - 1, 1 ] ) {

            for ( const sz of [ - 1, 1 ] ) {

                if ( sx === sy && sy === sz ) continue;
                if ( rand() > 0.7 ) continue;

                const radius = 0.7 + rand() * 0.9;
                const out = radius * ( 0.45 + rand() * 0.3 ) / Math.sqrt( 3 );

                chips.push( { center: [ sx * ( half + out ), sy * ( half + out ), sz * ( half + out ) ], radius } );

            }

        }

    }

    // Scars on the faces, away from the central motif
    for ( let i = 0; i < 5; i ++ ) {

        const axis = Math.floor( rand() * 3 );
        const sign = rand() < 0.5 ? - 1 : 1;
        const angle = rand() * Math.PI * 2;
        const distance = 2.6 + rand() * 1.4;
        const radius = 1.4 + rand() * 1.2;
        const depth = 0.1 + rand() * 0.14;

        const center = [ 0, 0, 0 ];
        center[ axis ] = sign * ( half + radius - depth );
        center[ ( axis + 1 ) % 3 ] = Math.cos( angle ) * distance;
        center[ ( axis + 2 ) % 3 ] = Math.sin( angle ) * distance;

        chips.push( { center, radius } );

    }

    return chips;

}

export function createErosion( half, seed = 4217 ) {

    const chips = createChips( half, createRandom( seed ) );

    // Moves a point of the pristine cube to where the worn cube has it. `out.damage` tells how deep it
    // sits in a chip, from 0 (original surface) to 1.
    function erode( x, y, z, out ) {

        const n = noise( x * 0.9 + 3.1, y * 0.9 + 7.7, z * 0.9 + 1.3 );
        const radius = 0.05 + 0.16 * n * n;
        const limit = half - radius;

        const cx = Math.max( - limit, Math.min( limit, x ) );
        const cy = Math.max( - limit, Math.min( limit, y ) );
        const cz = Math.max( - limit, Math.min( limit, z ) );
        const length = Math.hypot( x - cx, y - cy, z - cz );

        if ( length > radius ) {

            const scale = radius / length;
            x = cx + ( x - cx ) * scale;
            y = cy + ( y - cy ) * scale;
            z = cz + ( z - cz ) * scale;

        }

        let damage = 0;

        for ( let i = 0; i < chips.length; i ++ ) {

            const chip = chips[ i ];
            const dx = x - chip.center[ 0 ];
            const dy = y - chip.center[ 1 ];
            const dz = z - chip.center[ 2 ];
            const distance = Math.sqrt( dx * dx + dy * dy + dz * dz );

            if ( distance >= chip.radius || distance < 1e-6 ) continue;

            const scale = chip.radius / distance;
            x = chip.center[ 0 ] + dx * scale;
            y = chip.center[ 1 ] + dy * scale;
            z = chip.center[ 2 ] + dz * scale;

            damage = Math.max( damage, ( chip.radius - distance ) / 0.05 );

        }

        out.x = x;
        out.y = y;
        out.z = z;
        out.damage = Math.min( 1, damage );

        return out;

    }

    return { erode };

}
